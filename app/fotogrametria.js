/* fotogrametria.js — separador Fotogrametria (página fotogrametria.html; servidor: fotogrametria.py)
 *
 * Mapa do voo (fotos, pontos do projeto, apoio), painéis Voos / Apoio / Processar / Resultados,
 * visor para marcar os pontos de apoio nas fotos e a barra do trabalho em curso (ODM ou importação).
 */
"use strict";
const $ = (s, el = document) => el.querySelector(s);
const esc = (t) => String(t ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const num = (v, d = 2) => Number(v).toLocaleString(IDIOMA.locale, { minimumFractionDigits: d, maximumFractionDigits: d });
const PID = new URLSearchParams(location.search).get("projeto");
if (!PID) location.href = "/app/inicio.html";
const QS = "?projeto=" + encodeURIComponent(PID);
const Q = (o) => new URLSearchParams({ projeto: PID, ...o }).toString();
const DIAG35 = 43.2666;

let geral = null;        // /api/foto/estado
let voo = null;          // /api/foto/voo (o voo aberto)
let pontos = [];         // pontos do projeto
let fotoSel = null;      // nome da foto escolhida no mapa

async function pedir(url, corpo) {
  const r = await fetch(url, corpo === undefined ? {} : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(d.erro || `Erro ${r.status}`); e.dados = d; throw e; }
  return d;
}
function estado(t, erro = false) { const e = $("#estado"); e.textContent = t || ""; e.style.color = erro ? "var(--erro)" : ""; }

for (const [id, url] of [["#aba-projeto", "/app/projeto.html"], ["#aba-superficie", "/app/topo.html"],
                         ["#aba-regras", "/app/regras.html"], ["#aba-foto", "/app/fotogrametria.html"],
                         ["#ir-visualizador", "/app/visualizador.html"], ["#ir-superficie", "/app/topo.html"]])
  $(id).href = url + QS;

/* ================================================================ carregar */
function vooEscolhido() {
  const h = (location.hash.match(/voo=([\w-]+)/) || [])[1];
  if (h) return h;
  try { return localStorage.getItem("foto:voo:" + PID); } catch { return null; }
}
function escolherVoo(id) {
  try { localStorage.setItem("foto:voo:" + PID, id || ""); } catch {}
  history.replaceState(null, "", location.pathname + location.search + (id ? "#voo=" + id : ""));
}

async function carregar(manterVista = false) {
  try {
    geral = await pedir("/api/foto/estado?" + Q({}));
    pontos = (await pedir("/api/foto/pontos?" + Q({}))).pontos;
  } catch (e) { $("#vazio-txt").innerHTML = `<p>${esc(e.message)}</p>`; return; }
  $("#contexto").innerHTML = `<strong>${esc(geral.projeto.nome)}</strong><span>${IDIOMA.t("EPSG:{epsg}", { epsg: geral.projeto.epsg })}</span>`;
  document.title = geral.projeto.nome + " · Fotogrametria";
  let id = vooEscolhido();
  if (!geral.voos.some((v) => v.id === id)) id = geral.voos[0]?.id || null;
  await abrirVoo(id, manterVista);
  mostrarTrabalho(geral.trabalho);
  if (geral.trabalho.estado === "a_processar") acompanhar();
}

async function abrirVoo(id, manterVista = false) {
  escolherVoo(id);
  voo = null;
  if (id) {
    try { voo = await pedir("/api/foto/voo?" + Q({ voo: id })); }
    catch (e) { estado(e.message, true); }
  }
  fotoSel = null;
  desenharPaineis();
  if (!manterVista) ajustar();
  desenhar();
}

/* ================================================================ painéis */
function desenharPaineis() {
  desenharVoos();
  desenharApoio();
  desenharProcessar();
  desenharResultados();
  const tem = !!voo;
  const planear = !!window.Plano?.ativo();
  $("#vazio").hidden = tem || planear;
  $("#acoes-vista").hidden = !tem && !planear;
  $("#legenda").hidden = !tem || planear;
  if (!tem) $("#vazio-txt").innerHTML = `<h2>${IDIOMA.t("Fotogrametria")}</h2>
    <p>${IDIOMA.t("Comece por um voo: em")} <b>${IDIOMA.t("Voos")}</b>, escolha a pasta com as fotos do drone. Depois marque os pontos de apoio,
    processe com o OpenDroneMap e traga a nuvem e a ortofoto para o projeto.</p>`;
}

function desenharVoos() {
  $("#lista-voos").innerHTML = geral.voos.length ? geral.voos.map((v) => {
    const r = v.resultados || {};
    const selos = [`<span class="selo">${IDIOMA.t("{fotos} fotos", { fotos: v.fotos })}</span>`,
      v.apoio ? `<span class="selo">${IDIOMA.t("{apoio} apoio", { apoio: v.apoio })}</span>` : "",
      v.verificacao ? `<span class="selo">${IDIOMA.t("{verificacao} verificação", { verificacao: v.verificacao })}</span>` : "",
      r.ortofoto || r.nuvem ? `<span class="selo ok">${IDIOMA.t("processado")}</span>` : "",
      r.importado ? `<span class="selo ok">${IDIOMA.t("no projeto")}</span>` : "",
      v.pasta_existe ? "" : `<span class="selo mal">${IDIOMA.t("fotos não encontradas")}</span>`].join("");
    return `<div class="voo" data-voo="${esc(v.id)}" aria-current="${voo?.id === v.id}">
      <b>${esc(v.nome)}</b><small>${esc((v.criado_em || "").replace("T", " "))}</small><div class="selos">${selos}</div></div>`;
  }).join("") : `<p class="nota">${IDIOMA.t("Ainda não há voos neste projeto.")}</p>`;
  for (const el of document.querySelectorAll(".voo")) el.onclick = () => abrirVoo(el.dataset.voo);

  $("#sec-voo").hidden = !voo;
  if (!voo) return;
  const c = voo.camara || {};
  const fotos = voo.fotos;
  const excl = fotos.filter((f) => f.excluida).length;
  $("#voo-titulo").textContent = voo.nome;
  const linhas = [
    [IDIOMA.t("Fotos"), excl ? IDIOMA.t("{n} ({excl} excluídas)", { n: fotos.length, excl }) : `${fotos.length}`],
    [IDIOMA.t("Câmara"), c.camara || "?"],
    [IDIOMA.t("Imagem"), c.w ? `${c.w} × ${c.h} px` : "?"],
    [IDIOMA.t("Altura de voo"), c.altura_tipica ? IDIOMA.t("{h} m (relativa à descolagem)", { h: num(c.altura_tipica, 0) }) : "?"],
    [IDIOMA.t("GSD"), c.gsd_cm ? `${num(c.gsd_cm, 2)} cm/pixel` : "?"],
    [IDIOMA.t("Data"), (c.data_inicio || "").slice(0, 16).replace(/:/g, (m, i) => i < 10 ? "-" : ":")],
    [IDIOMA.t("RTK"), c.rtk ? IDIOMA.t("{n} fotos com RTK fixo", { n: c.rtk }) : IDIOMA.t("não")],
  ];
  if (c.obliquas) linhas.push([IDIOMA.t("Oblíquas"), `${c.obliquas}`]);
  $("#voo-ficha").innerHTML = linhas.map(([a, b]) => `<dt>${a}</dt><dd>${esc(b)}</dd>`).join("");
  const av = [];
  if (voo.sem_gps) av.push(IDIOMA.t("{sem_gps} fotos sem GPS (o ODM ignora-as).", { sem_gps: voo.sem_gps }));
  if (!voo.pasta_existe) av.push(IDIOMA.t("A pasta das fotos não está neste computador."));
  if (!c.rtk) av.push(IDIOMA.t("Sem RTK: a precisão depende dos pontos de apoio."));
  $("#voo-avisos").textContent = av.join(" ");
  $("#voo-pasta").textContent = voo.pasta_fotos;
}

$("#btn-novo").onclick = async () => {
  $("#novo-estado").textContent = IDIOMA.t("Escolha a pasta na janela que abriu (pode estar atrás desta)…");
  $("#novo-estado").className = "nota";
  try {
    const r = await pedir("/api/foto/voo/novo", { projeto: PID, nome: $("#novo-nome").value.trim() });
    if (r.cancelado) { $("#novo-estado").textContent = ""; return; }
    $("#novo-estado").textContent = r.sem_gps ? IDIOMA.t("{fotos} fotos lidas, {sem_gps} sem GPS.", { fotos: r.fotos, sem_gps: r.sem_gps })
      : IDIOMA.t("{fotos} fotos lidas.", { fotos: r.fotos });
    $("#novo-nome").value = "";
    escolherVoo(r.voo);
    await carregar();
  } catch (e) { $("#novo-estado").textContent = e.message; $("#novo-estado").className = "nota erro"; }
};
$("#btn-abrir-fotos").onclick = () => pedir("/api/foto/abrir", { projeto: PID, voo: voo.id, o: "fotos" }).catch((e) => estado(e.message, true));
$("#btn-apagar-voo").onclick = async () => {
  const r = await window.ESCOLHA(IDIOMA.t("Apagar o voo “{nome}”? Não se pode desfazer. As fotos originais não são tocadas; a pasta de trabalho do ODM pode ter dezenas de GB.", { nome: voo.nome }),
    [{ valor: "tudo", rot: IDIOMA.t("Apagar tudo"), perigo: true }, { valor: "voo", rot: IDIOMA.t("Apagar e deixar a pasta") }]);
  if (!r) return;
  const pesado = r === "tudo";
  try { await pedir("/api/foto/voo/apagar", { projeto: PID, voo: voo.id, trabalho: pesado }); escolherVoo(""); await carregar(); }
  catch (e) { estado(e.message, true); }
};

/* ---------------------------------------------------------------- apoio: escolher pontos do projeto */
const escolhidos = new Set();          // números dos pontos escolhidos na lista (ou no mapa)
let naFoto = new Map();                // número -> o ponto cai em alguma foto do voo?

function filtroPontos(texto) {
  const partes = texto.split(/[,;]+/).map((s) => s.trim()).filter(Boolean);
  if (!partes.length) return pontos;
  const testes = partes.map((p) => {
    const m = p.match(/^(\d+)\s*-\s*(\d+)$/);
    if (m) { const a = +m[1], b = +m[2]; return (q) => /^\d+$/.test(String(q.num)) && +q.num >= Math.min(a, b) && +q.num <= Math.max(a, b); }
    if (p.includes("*")) {
      const re = new RegExp("^" + p.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*") + "$", "i");
      return (q) => re.test(String(q.num)) || re.test(String(q.desc || ""));
    }
    const t = p.toLowerCase();   // sem *: procura em qualquer parte do número ou da descrição
    return (q) => String(q.num).toLowerCase().includes(t) || String(q.desc || "").toLowerCase().includes(t);
  });
  return pontos.filter((q) => testes.some((t) => t(q)));
}
function calcularNaFoto() {
  naFoto = new Map();
  if (!voo) return;
  const caixas = voo.fotos.filter((f) => !f.excluida).map((f) => {
    const c = cantos(f); if (!c) return null;
    const xs = c.map((v) => v[0]), ys = c.map((v) => v[1]);
    return { c, x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
  }).filter(Boolean);
  for (const q of pontos)
    naFoto.set(String(q.num), caixas.some((k) => q.x >= k.x0 && q.x <= k.x1 && q.y >= k.y0 && q.y <= k.y1 && dentroPoligono(q.x, q.y, k.c)));
}
const dentroDoVoo = (q) => !!naFoto.get(String(q.num));
const noVoo = () => new Map((voo?.apoio.pontos || []).map((p) => [String(p.num), p.papel]));
const ordemNum = (a, b) => String(a.num).localeCompare(String(b.num), "pt", { numeric: true });

function visiveis() {
  const origem = $("#ap-origem").value;
  return filtroPontos($("#ap-filtro").value)
    .filter((q) => !origem || (q.origem || "") === origem)
    .filter((q) => !$("#ap-nas-fotos").checked || dentroDoVoo(q))
    .sort(ordemNum);
}
function desenharEscolha() {
  const sel = $("#ap-origem"), atual = sel.value;
  const origens = [...new Set(pontos.map((q) => q.origem || ""))].sort();
  sel.innerHTML = `<option value="">${IDIOMA.t("Todas as origens")}</option>` +
    origens.map((o) => `<option value="${esc(o)}">${esc(o || "(sem origem)")}</option>`).join("");
  sel.value = origens.includes(atual) ? atual : "";
  if (!voo) { $("#ap-escolha").innerHTML = `<div class="vazio-ap">${IDIOMA.t("Abra um voo primeiro.")}</div>`; return; }
  const ja = noVoo(), l = visiveis(), MAX = 600;
  $("#ap-escolha").innerHTML = l.length ? l.slice(0, MAX).map((q) => {
    const k = String(q.num), papel = ja.get(k);
    return `<label class="${papel ? "ja" : ""}" title="E ${num(q.x, 3)} · N ${num(q.y, 3)} · Z ${num(q.z, 3)}">
      <input type="checkbox" data-num="${esc(k)}" ${papel ? "disabled checked" : escolhidos.has(k) ? "checked" : ""}>
      <span class="n">${esc(k)}</span><span class="d">${esc(q.desc || "—")}</span>
      <span class="o">${papel ? (papel === "apoio" ? "já: apoio" : "já: verif.") : esc(q.origem || "")}</span></label>`;
  }).join("") + (l.length > MAX ? `<div class="vazio-ap">${IDIOMA.t("… e mais {n}. Procure para reduzir a lista.", { n: l.length - MAX })}</div>` : "")
    : `<div class="vazio-ap">${pontos.length ? "Nenhum ponto com estes filtros." : "O projeto ainda não tem pontos. Importe o CSV dos alvos acima."}</div>`;
  for (const c of document.querySelectorAll("#ap-escolha input:not(:disabled)"))
    c.onchange = () => { c.checked ? escolhidos.add(c.dataset.num) : escolhidos.delete(c.dataset.num); contarEscolha(); desenhar(); };
  contarEscolha();
}
function contarEscolha() {
  const ja = noVoo();
  for (const k of [...escolhidos]) if (ja.has(k)) escolhidos.delete(k);
  const livres = visiveis().filter((q) => !ja.has(String(q.num)));
  const n = escolhidos.size;
  $("#ap-previa").textContent = `${visiveis().length} na lista` + (n ? ` · ${n} escolhido${n === 1 ? "" : "s"}` : "");
  const todos = $("#ap-todos");
  const marcados = livres.filter((q) => escolhidos.has(String(q.num))).length;
  todos.checked = livres.length > 0 && marcados === livres.length;
  todos.indeterminate = marcados > 0 && marcados < livres.length;
  todos.disabled = !livres.length;
  $("#ap-limpar").hidden = !n;
  $("#ap-juntar-apoio").disabled = $("#ap-juntar-verif").disabled = !n;
  $("#ap-juntar-apoio").textContent = n ? IDIOMA.t("Acrescentar {n} como apoio", { n }) : IDIOMA.t("Acrescentar como apoio");
  $("#ap-juntar-verif").textContent = n ? IDIOMA.t("Acrescentar {n} como verificação", { n }) : IDIOMA.t("Acrescentar como verificação");
}
$("#ap-todos").onchange = () => {
  const ja = noVoo();
  for (const q of visiveis()) if (!ja.has(String(q.num))) $("#ap-todos").checked ? escolhidos.add(String(q.num)) : escolhidos.delete(String(q.num));
  desenharEscolha(); desenhar();
};
$("#ap-limpar").onclick = () => { escolhidos.clear(); desenharEscolha(); desenhar(); };
$("#ap-filtro").oninput = $("#ap-origem").onchange = $("#ap-nas-fotos").onchange = desenharEscolha;

async function gravarApoio(lista) {
  try { await pedir("/api/foto/apoio", { projeto: PID, voo: voo.id, pontos: lista }); await abrirVoo(voo.id, true); return true; }
  catch (e) { estado(e.message, true); return false; }
}
async function juntarNums(nums, papel) {
  const atuais = voo.apoio.pontos.map((p) => ({ num: String(p.num), papel: p.papel }));
  const ja = new Set(atuais.map((p) => p.num));
  let n = 0;
  for (const k of nums) if (!ja.has(String(k))) { atuais.push({ num: String(k), papel }); n++; }
  if (n) await gravarApoio(atuais);
  return n;
}
async function juntar(papel) {
  if (!voo || !escolhidos.size) return;
  const nums = [...escolhidos];
  const fora = nums.filter((k) => !naFoto.get(k)).length;
  if (fora && !confirm(IDIOMA.t("{fora} dos pontos escolhidos não cai em nenhuma foto (pela posição das fotos). Juntar mesmo assim?", { fora }))) return;
  escolhidos.clear();
  const n = await juntarNums(nums, papel);
  estado(papel === "apoio" ? (n === 1 ? IDIOMA.t("1 ponto acrescentado como apoio.") : IDIOMA.t("{n} pontos acrescentados como apoio.", { n }))
    : (n === 1 ? IDIOMA.t("1 ponto acrescentado como verificação.") : IDIOMA.t("{n} pontos acrescentados como verificação.", { n })));
}
$("#ap-juntar-apoio").onclick = () => juntar("apoio");
$("#ap-juntar-verif").onclick = () => juntar("verificacao");

/* ---------------------------------------------------------------- apoio: importar o CSV dos alvos */
let csv = null;   // { nome, texto }
$("#csv-escolher").onclick = () => $("#csv-ficheiro").click();
$("#csv-ficheiro").onchange = async () => {
  const f = $("#csv-ficheiro").files[0];
  $("#csv-ficheiro").value = "";
  if (!f) return;
  const buf = await f.arrayBuffer();
  let texto;
  try { texto = new TextDecoder("utf-8", { fatal: true }).decode(buf); }      // UTF-8 ou ANSI (Excel)
  catch { texto = new TextDecoder("windows-1252").decode(buf); }
  csv = { nome: f.name, texto };
  $("#csv-nome").textContent = f.name;
  $("#csv-caixa").hidden = false;
  try { const b = await pedir("/api/topo/biblioteca");
        $("#csv-origens").innerHTML = (b.origens || []).map((o) => `<option value="${esc(o)}">`).join(""); } catch {}
  simularCsv();
};
const opcoesCsv = () => ({ texto: csv.texto, nome: csv.nome, formato: $("#csv-formato").value,
                           origem: $("#csv-origem").value.trim(), repetidos: $("#csv-repetidos").value });
async function simularCsv() {
  if (!csv) return;
  $("#csv-importar").disabled = true;
  try {
    const r = await pedir(`/api/projetos/${encodeURIComponent(PID)}/importar-csv`, { ...opcoesCsv(), simular: true });
    const a = [IDIOMA.t("{n} pontos no ficheiro.", { n: r.lidos })];
    if (r.repetidos_no_projeto) {
      const como = { ignorar: IDIOMA.t("ficam os do projeto"), substituir: IDIOMA.t("serão substituídos"), renumerar: IDIOMA.t("serão renumerados") }[$("#csv-repetidos").value];
      a.push(r.repetidos_no_projeto === 1 ? IDIOMA.t("1 já existe no projeto ({como}).", { como })
        : IDIOMA.t("{n} já existem no projeto ({como}).", { n: r.repetidos_no_projeto, como }));
    }
    if (r.repetidos_no_ficheiro) a.push(IDIOMA.t("{repetidos_no_ficheiro} repetidos no próprio ficheiro (são renumerados).", { repetidos_no_ficheiro: r.repetidos_no_ficheiro }));
    if (r.avisos?.length) a.push(r.avisos.slice(0, 3).join(" "));
    $("#csv-previa").textContent = a.join(" ");
    $("#csv-previa").className = "nota";
    $("#csv-importar").disabled = !r.lidos;
  } catch (e) { $("#csv-previa").textContent = e.message; $("#csv-previa").className = "nota erro"; }
}
$("#csv-formato").onchange = $("#csv-repetidos").onchange = simularCsv;
$("#csv-cancelar").onclick = () => { csv = null; $("#csv-caixa").hidden = true; };
$("#csv-importar").onclick = async () => {
  if (!csv) return;
  $("#csv-importar").disabled = true;
  try {
    const opcoes = opcoesCsv();
    const r = await pedir(`/api/projetos/${encodeURIComponent(PID)}/importar-csv`, opcoes);
    // números do ficheiro (1.ª coluna): com "ignorar", os que já existiam também são os alvos
    const doFicheiro = new Set(csv.texto.split(/\r?\n/).map((l) => l.split(/[,;\t]/)[0].trim()).filter(Boolean));
    pontos = (await pedir("/api/foto/pontos?" + Q({}))).pontos;
    calcularNaFoto();
    let juntos = 0;
    if ($("#csv-juntar").checked && voo) {
      const alvo = pontos.filter((q) => (q.fonte === r.fonte || (opcoes.repetidos === "ignorar" && doFicheiro.has(String(q.num)))) && dentroDoVoo(q));
      juntos = await juntarNums(alvo.map((q) => q.num), $("#csv-papel").value);
    } else desenharPaineis();
    csv = null; $("#csv-caixa").hidden = true;
    estado(IDIOMA.t("{acrescentados} pontos importados", { acrescentados: r.acrescentados }) + (r.substituidos ? IDIOMA.t(", {n} substituídos", { n: r.substituidos }) : "") +
           (juntos ? IDIOMA.t("; {n} juntados ao voo.", { n: juntos }) : "."));
    desenhar();
  } catch (e) { $("#csv-previa").textContent = e.message; $("#csv-previa").className = "nota erro"; $("#csv-importar").disabled = false; }
};

function desenharApoio() {
  calcularNaFoto();
  desenharEscolha();
  const l = voo?.apoio.pontos || [];
  $("#ap-conta").textContent = l.length || "";
  if (!voo) { $("#ap-lista").innerHTML = `<p class="nota">${IDIOMA.t("Abra um voo primeiro.")}</p>`; $("#ap-resumo").textContent = ""; return; }
  $("#ap-lista").innerHTML = l.length ? l.map((p, i) => {
    const cl = p.marcas >= 3 ? "ok" : p.marcas >= 2 ? "am" : "mal";
    return `<div class="ap${p.existe ? "" : " falta"}" data-i="${i}">
      <span class="nm"><b>${esc(p.num)}</b><small>${esc(p.existe ? p.desc || "—" : "já não existe no projeto")}</small></span>
      <select data-papel aria-label="${IDIOMA.t("Papel do ponto")}"><option value="apoio"${p.papel === "apoio" ? " selected" : ""}>${IDIOMA.t("apoio")}</option>
        <option value="verificacao"${p.papel === "verificacao" ? " selected" : ""}>${IDIOMA.t("verificação")}</option></select>
      <button class="mini" data-marcar ${p.existe ? "" : "disabled"} title="${IDIOMA.t("Marcar nas fotos")}"><span class="selo ${cl}">${p.marcas}</span> ${IDIOMA.t("Marcar")}</button>
      <button class="mini fantasma" data-tirar title="${IDIOMA.t("Tirar do voo (o ponto fica no projeto)")}">✕</button></div>`;
  }).join("") : `<p class="nota">${IDIOMA.t("Escolha os alvos na lista de cima (ou no mapa) e junte-os.")}</p>`;
  for (const el of document.querySelectorAll(".ap")) {
    const p = l[+el.dataset.i];
    $("[data-papel]", el).onchange = (e) => gravarApoio(l.map((q) => ({ num: q.num, papel: q === p ? e.target.value : q.papel })));
    $("[data-tirar]", el).onclick = () => gravarApoio(l.filter((q) => q !== p).map((q) => ({ num: q.num, papel: q.papel })));
    $("[data-marcar]", el).onclick = () => abrirMarcar(p.num);
  }
  const ap = l.filter((p) => p.papel === "apoio"), vf = l.filter((p) => p.papel === "verificacao");
  const prontos = ap.filter((p) => p.marcas >= 2).length;
  const r = [];
  if (l.length) r.push(IDIOMA.t("{prontos} de {n} pontos de apoio prontos (2 ou mais fotos; o ideal são 3 a 5).", { prontos, n: ap.length }));
  if (ap.length && ap.length < 5) r.push(IDIOMA.t("Recomenda-se pelo menos 5 pontos de apoio, espalhados pela área toda e não em linha."));
  if (!vf.length && l.length) r.push(IDIOMA.t("Sem pontos de verificação, a precisão não pode ser medida de forma independente."));
  $("#ap-resumo").textContent = r.join(" ");
  $("#ap-marcar-prox").disabled = !l.some((p) => p.existe && p.marcas < 3);
}
$("#ap-marcar-prox").onclick = () => {
  const p = voo.apoio.pontos.find((q) => q.existe && q.marcas < 3);
  if (p) abrirMarcar(p.num);
};

/* ---------------------------------------------------------------- processar */
function motorAtual() { return $("#op-motor").value || "odm"; }
function desenharProcessar() {
  const motor = voo?.opcoes?.motor || "odm";
  $("#op-motor").value = motor;
  document.body.dataset.motor = motor;
  const q0 = $("#op-qual");      // a lista de qualidade do ODM fica sempre preenchida (lerOpcoes lê-a)
  if (!q0.options.length && geral) q0.innerHTML = Object.entries(geral.qualidades).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join("");
  q0.value = voo?.opcoes?.qualidade || "normal";
  if (motor === "metashape") return desenharProcessarMs();
  const odm = geral?.odm;
  $("#odm-estado").innerHTML = odm
    ? `<p class="nota">${IDIOMA.t("Encontrado:")}</p><code class="cam">${esc(odm)}</code>`
    : `<p class="nota aviso">${IDIOMA.t("O ODM ainda não está instalado (ou não o encontro).")}</p>
       <p class="nota">${IDIOMA.t("Descarregue o instalador do Windows (<b>ODM_Setup_…exe</b>) em {link}, instale-o e depois indique aqui o <code>run.bat</code> da pasta onde ficou.",
         { link: '<a href="https://github.com/OpenDroneMap/ODM/releases" target="_blank" rel="noopener">github.com/OpenDroneMap/ODM/releases</a>' })}</p>`;
  $("#btn-odm").textContent = odm ? IDIOMA.t("Mudar…") : IDIOMA.t("Indicar o run.bat do ODM…");
  const q = $("#op-qual");
  if (!q.options.length && geral) q.innerHTML = Object.entries(geral.qualidades).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join("");
  if (!voo) { $("#btn-processar").disabled = true; $("#proc-resumo").textContent = IDIOMA.t("Abra um voo primeiro."); return; }
  const op = voo.opcoes || {}, c = voo.camara || {};
  q.value = op.qualidade || "normal";
  $("#op-orto").value = op.orto_cm ?? "";
  $("#op-orto").placeholder = c.gsd_cm ? num(Math.max(Math.round(c.gsd_cm * 10) / 10, 1), 1) : "auto";
  $("#op-mds").value = op.mds_cm ?? "";
  $("#op-mds").placeholder = c.gsd_cm ? String(Math.max(Math.round(c.gsd_cm * 2.5), 5)) : "auto";
  $("#op-mdt").checked = op.mdt ?? true;
  $("#op-obt").checked = op.obturador ?? !!c.obturador_rolante;
  $("#op-sem3d").checked = op.sem_modelo3d ?? true;
  $("#op-nucleos").value = op.nucleos ?? "";
  $("#op-extra").value = op.extra ?? "";
  desenharOpcoesOdm();
  const n = voo.fotos.filter((f) => !f.excluida).length;
  const prontos = voo.apoio.pontos.filter((p) => p.papel === "apoio" && p.existe && p.marcas >= 2).length;
  const a = [IDIOMA.t("{n} fotos.", { n })];
  a.push(prontos ? IDIOMA.t("{n} pontos de apoio vão no gcp_list.txt.", { n: prontos })
                 : IDIOMA.t("Sem pontos de apoio marcados: a posição vem só do GPS das fotos (erros de metros, sobretudo na cota)."));
  if (c.gsd_cm) a.push(IDIOMA.t("GSD de {gsd_cm} cm.", { gsd_cm: num(c.gsd_cm, 1) }));
  $("#proc-resumo").textContent = a.join(" ");
  $("#btn-processar").disabled = !odm || !voo.pasta_existe || ocupado();
  $("#btn-processar").textContent = IDIOMA.t("Processar com o ODM");
}
function desenharProcessarMs() {
  const ms = geral?.metashape;
  $("#odm-estado").innerHTML = ms
    ? `<p class="nota">${IDIOMA.t("Encontrado:")}</p><code class="cam">${esc(ms)}</code>`
    : `<p class="nota aviso">${IDIOMA.t("Não encontro o Metashape Professional.")}</p><p class="nota">${IDIOMA.t("Indique o <code>metashape.exe</code> (normalmente em {pasta}).", { pasta: "<code>C:\\Program Files\\Agisoft\\Metashape Pro</code>" })}</p>`;
  $("#btn-odm").textContent = ms ? IDIOMA.t("Mudar…") : IDIOMA.t("Indicar o metashape.exe…");
  if (!voo) { $("#btn-processar").disabled = true; $("#proc-resumo").textContent = IDIOMA.t("Abra um voo primeiro."); return; }
  const op = voo.opcoes || {}, c = voo.camara || {};
  $("#op-orto").value = op.orto_cm ?? ""; $("#op-mds").value = op.mds_cm ?? "";
  $("#op-obt").checked = op.obturador ?? !!c.obturador_rolante;
  // opções do Metashape (lista vem do servidor: MS_OPCOES)
  const escolhidas = op.ms || {};
  let grupo = "", h = "";
  for (const o of geral.ms_opcoes || []) {
    if (o.grupo !== grupo) { grupo = o.grupo; h += `<h3 class="odm-g">${esc(grupo)}</h3>`; }
    const v = escolhidas[o.nome];
    const base = o.tipo === "sim" ? (o.padrao ? "sim" : "não") : o.tipo === "lista" ? (o.valores.find((x) => x[0] === o.padrao) || [, o.padrao])[1] : String(o.padrao).replace(".", ",");
    let campo;
    if (o.tipo === "lista" || o.tipo === "sim") {
      const vals = o.tipo === "lista" ? o.valores : [["true", "sim"], ["false", "não"]];
      campo = `<select data-ms="${o.nome}"><option value="">${esc(base)}</option>` +
        vals.map(([k, t]) => `<option value="${esc(k)}" ${String(v) === k ? "selected" : ""}>${esc(t)}</option>`).join("") + `</select>`;
    } else campo = `<input type="number" data-ms="${o.nome}" placeholder="${esc(base)}" value="${v ?? ""}" step="any">`;
    h += `<div class="odm-o${v !== undefined && v !== "" ? " mudada" : ""}"><label>${esc(o.nome)}</label>${campo}<small>${esc(o.ajuda)}</small></div>`;
  }
  $("#ms-todas").innerHTML = h;
  for (const el of document.querySelectorAll("#ms-todas [data-ms]")) el.onchange = gravarOpcoes;
  const n = Object.keys(escolhidas).length;
  $("#ms-n").hidden = !n; $("#ms-n").textContent = n ? IDIOMA.t("{n} à mão", { n }) : "";
  const nf = voo.fotos.filter((f) => !f.excluida).length;
  const ap = voo.apoio.pontos.filter((p) => p.existe && p.marcas >= 1);
  const a = [IDIOMA.t("{n} fotos.", { n: nf }), ap.length ? IDIOMA.t("{a} marcadores de apoio e {v} de verificação vão para o Metashape.", { a: ap.filter((p) => p.papel === "apoio").length, v: ap.filter((p) => p.papel === "verificacao").length })
                                       : IDIOMA.t("Sem pontos marcados: a posição vem só do GPS das fotos.")];
  if ((op.ms || {}).so_ajuste) a.push(IDIOMA.t("Só o ajuste: para depois da otimização da câmara."));
  $("#proc-resumo").textContent = a.join(" ");
  $("#btn-processar").disabled = !ms || !voo.pasta_existe || ocupado();
  $("#btn-processar").textContent = (op.ms || {}).so_ajuste ? IDIOMA.t("Ajustar com o Metashape") : IDIOMA.t("Processar com o Metashape");
}
function lerMs() {
  const o = {};
  for (const el of document.querySelectorAll("#ms-todas [data-ms]")) {
    const v = el.value.trim();
    if (v === "") continue;
    o[el.dataset.ms] = el.tagName === "SELECT" && (v === "true" || v === "false") ? v === "true"
      : el.type === "number" ? Number(v.replace(",", ".")) : v;
  }
  return o;
}
$("#op-motor").onchange = () => { if (!voo) return; voo.opcoes = { ...lerOpcoes(), motor: motorAtual() }; gravarOpcoes(); desenharProcessar(); };
/* "Todas as opções do ODM": geradas a partir da lista do servidor (fotogrametria.py, ODM_OPCOES) */
function valorPerfil(nome) {
  const perfil = geral.perfis?.[$("#op-qual").value] || {};
  return nome in perfil ? perfil[nome] : undefined;
}
function desenharOpcoesOdm() {
  const caixa = $("#odm-todas"), escolhidas = voo?.opcoes?.odm || {};
  let grupo = "", h = "";
  for (const o of geral.odm_opcoes || []) {
    if (o.grupo !== grupo) { grupo = o.grupo; h += `<h3 class="odm-g">${esc(grupo)}</h3>`; }
    const v = escolhidas[o.nome], perfil = valorPerfil(o.nome);
    const base = perfil !== undefined ? `${perfil} (perfil)` : `${o.tipo === "sim" ? (o.padrao ? "sim" : "não") : o.padrao === "" ? "nenhum" : o.padrao} (ODM)`;
    let campo;
    if (o.tipo === "lista" || o.tipo === "sim" || o.tipo === "voo") {
      const vals = o.tipo === "lista" ? o.valores.map((x) => [x, x])
        : o.tipo === "sim" ? [["true", "sim"], ["false", "não"]]
        : geral.voos.filter((x) => x.id !== voo?.id).map((x) => [x.id, x.tem_cameras ? x.nome : IDIOMA.t("{nome} (sem calibração)", { nome: x.nome })]);
      campo = `<select data-odm="${o.nome}"><option value="">${esc(base)}</option>` +
        vals.map(([k, t]) => `<option value="${esc(k)}" ${String(v) === k ? "selected" : ""}>${esc(t)}</option>`).join("") + `</select>`;
    } else campo = `<input type="number" data-odm="${o.nome}" placeholder="${esc(base)}" value="${v ?? ""}" step="any">`;
    h += `<div class="odm-o${v !== undefined && v !== "" ? " mudada" : ""}"><label title="--${o.nome}">${esc(o.nome)}</label>${campo}<small>${esc(o.ajuda)}</small></div>`;
  }
  caixa.innerHTML = h;
  for (const el of caixa.querySelectorAll("[data-odm]")) el.onchange = gravarOpcoes;
  const n = Object.keys(escolhidas).length;
  $("#odm-n").hidden = !n; $("#odm-n").textContent = n ? IDIOMA.t("{n} à mão", { n }) : "";
  $("#odm-comando").textContent = comandoOdm();
}
function lerOdm() {
  const o = {};
  for (const el of document.querySelectorAll("#odm-todas [data-odm]")) {
    const v = el.value.trim();
    if (v === "") continue;
    o[el.dataset.odm] = el.tagName === "SELECT" && (v === "true" || v === "false") ? v === "true"
      : el.type === "number" ? Number(v.replace(",", ".")) : v;
  }
  return o;
}
function comandoOdm() {
  // o mesmo que montar_opcoes() no servidor, para se ver antes de processar
  const op = voo?.opcoes || {}, perfil = geral.perfis?.[op.qualidade || "normal"] || {};
  const val = { ...perfil, ...(op.odm || {}) }, a = [];
  for (const o of geral.odm_opcoes || []) {
    if (!(o.nome in val)) continue;
    const x = val[o.nome];
    if (o.tipo === "sim") { if (x === true) a.push("--" + o.nome); }
    else if (o.tipo === "voo") a.push(IDIOMA.t("--cameras (calibração de {x})", { x }));
    else a.push(`--${o.nome} ${x}`);
  }
  if (op.mdt ?? true) a.push("--dtm");
  if ((op.sem_modelo3d ?? true) && !val["use-3dmesh"]) a.push("--skip-3dmodel");
  if (op.obturador ?? voo?.camara?.obturador_rolante) a.push("--rolling-shutter");
  if (op.extra) a.push(op.extra);
  return "--dsm --orthophoto-resolution … --dem-resolution … " + a.join(" ");
}
function gravarOpcoes() {
  if (!voo) return;
  voo.opcoes = lerOpcoes();
  if (motorAtual() === "metashape") desenharProcessarMs(); else desenharOpcoesOdm();
  pedir("/api/foto/voo/opcoes", { projeto: PID, voo: voo.id, opcoes: voo.opcoes }).catch((e) => estado(e.message, true));
}
$("#odm-limpar").onclick = () => { for (const el of document.querySelectorAll("#odm-todas [data-odm]")) el.value = ""; gravarOpcoes(); };

function lerOpcoes() {
  const n = (id) => { const v = parseFloat($(id).value.replace(",", ".")); return Number.isFinite(v) && v > 0 ? v : null; };
  return { qualidade: $("#op-qual").value, orto_cm: n("#op-orto"), mds_cm: n("#op-mds"), mdt: $("#op-mdt").checked,
           obturador: $("#op-obt").checked, sem_modelo3d: $("#op-sem3d").checked, nucleos: n("#op-nucleos"),
           extra: $("#op-extra").value.trim(), motor: motorAtual(),
           odm: motorAtual() === "odm" ? lerOdm() : (voo?.opcoes?.odm || {}),
           ms: motorAtual() === "metashape" ? lerMs() : (voo?.opcoes?.ms || {}) };
}
for (const id of ["#op-qual", "#op-orto", "#op-mds", "#op-mdt", "#op-obt", "#op-sem3d", "#op-nucleos", "#op-extra"])
  $(id).onchange = gravarOpcoes;

$("#btn-odm").onclick = async () => {
  const ms = motorAtual() === "metashape";
  try { const r = await pedir(ms ? "/api/foto/metashape" : "/api/foto/odm", {});
        if (!r.cancelado) { geral[ms ? "metashape" : "odm"] = r.caminho; desenharProcessar(); } }
  catch (e) { estado(e.message, true); }
};
$("#btn-processar").onclick = async (ev, ignorar = false) => {
  try {
    await pedir("/api/foto/voo/opcoes", { projeto: PID, voo: voo.id, opcoes: lerOpcoes() });
    await pedir("/api/foto/processar", { projeto: PID, voo: voo.id, recomecar: $("#op-recomecar").checked, ignorar_espaco: ignorar });
    $("#op-recomecar").checked = false;
    acompanhar();
  } catch (e) {
    if (e.dados?.espaco && confirm(e.message + "\n\n" + IDIOMA.t("Continuar mesmo assim?"))) return $("#btn-processar").onclick(ev, true);
    estado(e.message, true);
  }
};

/* ---------------------------------------------------------------- resultados */
const ROT_RES = { nuvem: [IDIOMA.t("Nuvem densa"), IDIOMA.t("classifica-se o solo e entra nas camadas do projeto")],
  ortofoto: [IDIOMA.t("Ortofoto"), IDIOMA.t("passa ao sistema do projeto e aparece na Superfície")],
  mds: [IDIOMA.t("MDS"), IDIOMA.t("superfície com edifícios e vegetação (GeoTIFF, para medir a precisão)")],
  mdt: [IDIOMA.t("MDT"), IDIOMA.t("terreno, filtrado pelo ODM (GeoTIFF)")] };
function desenharResultados() {
  const r = voo?.resultados || {};
  const imp = r.importado || {};
  const ks = Object.keys(ROT_RES).filter((k) => r[k]);
  $("#res-lista").innerHTML = ks.length ? ks.map((k) => `<label class="res"><input type="checkbox" data-res="${k}" ${k === "mdt" ? "" : "checked"}>
      <span><b>${ROT_RES[k][0]}</b> <small>${IDIOMA.t("{mb} MB", { mb: num(r[k].mb, 0) })}</small><br><small>${ROT_RES[k][1]}</small></span>
      <span>${imp[k] ? `<span class="selo ok">${IDIOMA.t("no projeto")}</span>` : ""}</span></label>`).join("")
    : `<p class="nota">${voo ? IDIOMA.t("Ainda não há resultados. Processe o voo primeiro.") : IDIOMA.t("Abra um voo primeiro.")}</p>`;
  $("#res-nota").textContent = imp.nuvem ? IDIOMA.t("Nuvem no projeto: {nome}", { nome: `${imp.nuvem.nome}.copc.laz` }) : "";
  $("#btn-importar").disabled = !ks.length || ocupado();
  $("#btn-relatorio").disabled = !r.relatorio;
  $("#btn-trabalho").disabled = !voo;
  $("#res-ir").hidden = !(imp.nuvem || imp.ortofoto);
  desenharOrtomosaico();
  desenharEstatisticas();
  const q = voo?.qualidade;
  if (!q) { $("#qualidade").innerHTML = `<p class="nota">${IDIOMA.t("Depois de trazer o MDS e a nuvem, as cotas dos pontos de apoio e de verificação são comparadas com eles.")}</p>`; return; }
  const est = (e, rot) => e ? `<p class="nota">${IDIOMA.t("<b>{rotulo}</b>: {n} pontos · média {media} m · EMQ <b>{emq} m</b> · maior {max} m", { rotulo: rot, n: e.n, media: num(e.media, 3), emq: num(e.rmse, 3), max: num(e.max, 3) })}</p>` : "";
  const cor = (d) => d == null ? "" : Math.abs(d) > 0.1 ? "var(--erro)" : Math.abs(d) > 0.05 ? "var(--destaque)" : "var(--ok)";
  const temNuvem = q.pontos.some((p) => p.dz_nuvem != null);
  $("#qualidade").innerHTML =
    est(q.verificacao_nuvem, IDIOMA.t("Verificação, na nuvem")) + est(q.verificacao, IDIOMA.t("Verificação, no MDS")) +
    est(q.apoio_nuvem, IDIOMA.t("Apoio, na nuvem")) + est(q.apoio, IDIOMA.t("Apoio, no MDS")) +
    `<table class="q"><tr><th>${IDIOMA.t("Ponto")}</th><th>${IDIOMA.t("Papel")}</th><th>${IDIOMA.t("Z campo")}</th>${temNuvem ? "<th>" + IDIOMA.t("ΔZ nuvem") + "</th>" : ""}<th>${IDIOMA.t("ΔZ MDS")}</th></tr>` +
    q.pontos.map((p) => `<tr title="Z MDS ${p.z_mds == null ? "—" : num(p.z_mds, 3)}${p.z_nuvem != null ? " · Z nuvem " + num(p.z_nuvem, 3) : ""}">
      <td>${esc(p.num)}</td><td>${p.papel === "apoio" ? IDIOMA.t("apoio") : IDIOMA.t("verif.")}</td><td>${num(p.z, 3)}</td>
      ${temNuvem ? `<td style="color:${cor(p.dz_nuvem)}">${p.dz_nuvem == null ? "—" : num(p.dz_nuvem, 3)}</td>` : ""}
      <td style="color:${cor(p.dz)}">${p.dz == null ? IDIOMA.t("fora") : num(p.dz, 3)}</td></tr>`).join("") +
    `</table><p class="nota" style="margin-top:6px">${IDIOMA.t("Só a altimetria. <b>Nuvem</b>: mediana dos pontos a 10 cm do centro do alvo.")}
     ${IDIOMA.t("<b>MDS</b>: célula do centro (mediana de 3×3), depende da interpolação. Se a nuvem estiver bem e o MDS mal, o problema é o MDS (resolução, buracos), não o ajuste.")}</p>`;
}
function desenharEstatisticas() {
  const e = voo?.estatisticas, el = $("#estat");
  $("#estat-tit").textContent = e?.motor === "metashape" ? IDIOMA.t("Ajuste do Metashape") : e ? IDIOMA.t("Ajuste do ODM") : IDIOMA.t("Ajuste");
  if (e?.motor === "metashape") return desenharErrosMs(e, el);
  if (!e) { el.innerHTML = `<p class="nota">${voo?.resultados?.nuvem ? IDIOMA.t("O ODM não deixou estatísticas (opensfm/stats/stats.json).") : IDIOMA.t("Aparece depois de processar.")}</p>`; return; }
  const l = [];
  if (e.fotos_total) l.push([IDIOMA.t("Fotos alinhadas"), IDIOMA.t("{a} de {n}", { a: e.fotos_alinhadas ?? "?", n: e.fotos_total }) + (e.fotos_alinhadas < e.fotos_total ? " ⚠" : "")]);
  if (e.pontos_esparsos) l.push([IDIOMA.t("Pontos homólogos"), Number(e.pontos_esparsos).toLocaleString(IDIOMA.locale)]);
  const er = (x) => [x.x, x.y, x.z].every((v) => v != null) ? `X ${num(x.x, 3)} · Y ${num(x.y, 3)} · Z ${num(x.z, 3)} m` : x.average_error != null ? `${num(x.average_error, 3)} m` : "—";
  if (e.apoio) l.push([IDIOMA.t("Resíduo nos pontos de apoio"), er(e.apoio)]);
  if (e.gps) l.push([IDIOMA.t("Resíduo no GPS das fotos"), er(e.gps)]);
  el.innerHTML = `<dl class="ficha">${l.map(([a, b]) => `<dt>${a}</dt><dd>${esc(b)}</dd>`).join("")}</dl>
    <p class="nota" style="margin-top:6px">${IDIOMA.t("É o número comparável aos relatórios dos outros programas: o erro do <b>ajuste</b> nos pontos de apoio.")}
    ${e.apoio && e.apoio.z != null && voo.qualidade?.apoio && voo.qualidade.apoio.rmse > 3 * Math.max(e.apoio.z, 0.01) ?
      "<br>" + IDIOMA.t("<b>Aqui o ajuste está bem melhor do que o MDS:</b> o erro vem sobretudo do MDS/nuvem (experimente pc-quality high e um MDS mais fino).") : ""}</p>`;
}
function desenharErrosMs(e, el) {
  const cm = (v) => v == null ? "—" : num(v * 100, 1);
  const cor = (v) => v == null ? "" : Math.abs(v) > 0.05 ? "var(--erro)" : Math.abs(v) > 0.03 ? "var(--destaque)" : "var(--ok)";
  const res = (r, rot) => r ? `<p class="nota"><b>${rot}</b> ${IDIOMA.t("({pontos}): XY", { pontos: r.pontos })} <b>${IDIOMA.t("{xy} cm", { xy: cm(r.xy) })}</b> · Z <b>${IDIOMA.t("{z} cm", { z: cm(r.z) })}</b> ${IDIOMA.t("· 3D {total} cm", { total: cm(r.total) })}</p>` : "";
  const fora = (e.nao_alinhadas || []).length;
  el.innerHTML = `<p class="nota">Metashape ${esc(e.versao_metashape || "")} · ${IDIOMA.t("{a} de {n} fotos alinhadas", { a: e.fotos_alinhadas, n: e.fotos_total })}${fora ? " ⚠" : ""}</p>` +
    (fora ? `<p class="nota aviso">${IDIOMA.t("{n} fotos não alinharam: estão a vermelho no mapa. Costuma ser uma zona ligada ao resto por pouca sobreposição ou com pouca textura. Veja onde ficam; se forem uma zona inteira, processe-a como voo à parte ou junte fotos de ligação.", { n: fora })}</p>` : "") +
    res(e.verificacao, IDIOMA.t("Verificação (independente)")) + res(e.apoio, IDIOMA.t("Apoio (no ajuste)")) +
    `<table class="q"><tr><th>${IDIOMA.t("Ponto")}</th><th></th><th>ΔE</th><th>ΔN</th><th>ΔZ</th><th>${IDIOMA.t("px")}</th></tr>` +
    (e.pontos || []).map((p) => p.sem_fotos
      ? `<tr title="${IDIOMA.t("Nenhuma das fotos onde foi marcado ficou alinhada: não entrou no ajuste")}"><td>${esc(p.num)}</td><td>${p.papel === "apoio" ? IDIOMA.t("ap.") : IDIOMA.t("verif.")}</td>
         <td colspan="4" style="color:var(--destaque);text-align:left">${IDIOMA.t("sem fotos alinhadas")}</td></tr>`
      : `<tr title="${IDIOMA.t("{fotos} fotos alinhadas com marca", { fotos: p.fotos })}"><td>${esc(p.num)}</td><td>${p.papel === "apoio" ? IDIOMA.t("ap.") : IDIOMA.t("verif.")}</td>
      <td style="color:${cor(p.e)}">${cm(p.e)}</td><td style="color:${cor(p.n)}">${cm(p.n)}</td><td style="color:${cor(p.z)}">${cm(p.z)}</td>
      <td style="color:${p.px > 1 ? "var(--erro)" : ""}">${p.px == null ? "—" : num(p.px, 2)}</td></tr>`).join("") +
    `</table><p class="nota" style="margin-top:6px">${IDIOMA.t("Erros em cm (estimado − campo) e erro das marcas em píxeis. Uma marca com mais de 1 px costuma estar mal posta: abra o ponto em Apoio e reveja-a. Os de verificação não entram no ajuste: são a medida honesta da precisão.")}</p>`;
}
function desenharOrtomosaico() {
  const r = voo?.resultados || {}, o = voo?.ortomosaico;
  const tem = !!(r.ortofoto || r.importado?.ortofoto);
  $("#btn-orto").disabled = !tem || ocupado();
  $("#orto-nota").textContent = tem ? IDIOMA.t("Sempre no sistema de coordenadas do projeto. Vai para a pasta das saídas, em fotogrametria.")
                                    : IDIOMA.t("Aparece depois de processar o voo (o ODM gera o ortomosaico).");
  $("#btn-orto-pasta").hidden = !o;
  $("#orto-feito").textContent = o ? `Último: ${o.em.replace("T", " ")} · ${num(o.resolucao_cm, 1)} cm · ${o.ficheiros.map((f) => f.split(/[\\/]/).pop()).join(", ")}` : "";
}
$("#btn-orto").onclick = async () => {
  const n = (id) => { const v = parseFloat($(id).value.replace(",", ".")); return Number.isFinite(v) && v > 0 ? v : null; };
  try {
    await pedir("/api/foto/ortomosaico", { projeto: PID, voo: voo.id, resolucao_cm: n("#orto-res"), folha_m: n("#orto-folha"),
      geotiff: $("#orto-geotiff").checked, folhas: $("#orto-folhas").checked, kmz: $("#orto-kmz").checked });
    acompanhar();
  } catch (e) { estado(e.message, true); }
};
$("#btn-orto-pasta").onclick = () => pedir("/api/foto/abrir", { projeto: PID, voo: voo.id, o: "ortomosaico" }).catch((e) => estado(e.message, true));
$("#btn-importar").onclick = async () => {
  const quer = {};
  for (const el of document.querySelectorAll("[data-res]")) quer[el.dataset.res] = el.checked;
  try { await pedir("/api/foto/importar", { projeto: PID, voo: voo.id, substituir: $("#res-substituir").checked, ...quer }); acompanhar(); }
  catch (e) { estado(e.message, true); }
};
$("#btn-relatorio").onclick = () => pedir("/api/foto/abrir", { projeto: PID, voo: voo.id, o: "relatorio" }).catch((e) => estado(e.message, true));
$("#btn-trabalho").onclick = () => pedir("/api/foto/abrir", { projeto: PID, voo: voo.id, o: "trabalho" }).catch((e) => estado(e.message, true));
$("#btn-limpar-trabalho").onclick = async () => {
  if (!confirm(IDIOMA.t("Apagar os ficheiros intermédios do processamento deste voo?") + "\n\n" +
               IDIOMA.t("Ficam o ortomosaico, o MDS/MDT, a nuvem, o relatório, a calibração da câmara e os registos. Para voltar a processar, o motor refaz o resto."))) return;
  try { const r = await pedir("/api/foto/limpar-trabalho", { projeto: PID, voo: voo.id });
        estado(`Libertados ${num(r.libertado_gb, 1)} GB (ficam ${num(r.fica_gb ?? 0, 1)} GB).`); }
  catch (e) { estado(e.message, true); }
};
$("#btn-qualidade").onclick = async () => {
  try { voo.qualidade = await pedir("/api/foto/qualidade", { projeto: PID, voo: voo.id }); desenharResultados(); }
  catch (e) { estado(e.message, true); }
};

/* ================================================================ trabalho em curso */
let temporizador = null, ultimoTrabalho = null;
const ocupado = () => ultimoTrabalho?.estado === "a_processar";
function tempo(s) { const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60; return h ? `${h} h ${m} min` : `${m} min ${s % 60} s`; }
function mostrarTrabalho(t) {
  ultimoTrabalho = t;
  const el = $("#trabalho");
  if (!t || t.estado === "livre") { el.hidden = true; return; }
  el.hidden = false;
  el.dataset.estado = t.estado;
  const acao = { odm: "ODM", metashape: "Metashape", importar: IDIOMA.t("Trazer para o projeto"), ortomosaico: IDIOMA.t("Ortomosaico") }[t.acao] || t.acao;
  $("#t-nome").textContent = `${acao} · ${t.nome || ""}`;
  const fim = { concluido: "Concluído", erro: "Falhou" + (t.ultimo_erro ? ": " + t.ultimo_erro : " (ver o registo)"), cancelado: "Cancelado" }[t.estado];
  $("#t-etapa").textContent = fim || t.etapa || IDIOMA.t("A começar…");
  $("#t-cheio").style.width = (t.estado === "concluido" ? 100 : t.progresso || 0) + "%";
  $("#t-tempo").textContent = t.segundos != null ? tempo(t.segundos) : "";
  $("#t-cancelar").hidden = t.estado !== "a_processar";
  $("#t-fechar").hidden = t.estado === "a_processar";
  const reg = $("#registo");
  const embaixo = reg.scrollTop + reg.clientHeight >= reg.scrollHeight - 4;
  reg.textContent = (t.saida || []).join("\n");
  if (embaixo) reg.scrollTop = reg.scrollHeight;
  if (t.estado === "erro") reg.hidden = false;
  $("#btn-processar").disabled = $("#btn-importar").disabled = t.estado === "a_processar";
}
function acompanhar() {
  clearTimeout(temporizador);
  const passo = async () => {
    let t;
    try { t = await pedir("/api/foto/trabalho"); } catch { temporizador = setTimeout(passo, 4000); return; }
    const antes = ultimoTrabalho?.estado;
    mostrarTrabalho(t);
    if (t.estado === "a_processar") temporizador = setTimeout(passo, 1500);
    else if (antes === "a_processar" || !antes) { await carregar(true); }
  };
  passo();
}
$("#t-registo").onclick = () => { $("#registo").hidden = !$("#registo").hidden; };
$("#t-cancelar").onclick = () => { if (confirm(IDIOMA.t("Cancelar o trabalho em curso?"))) pedir("/api/foto/cancelar", {}); };
$("#t-fechar").onclick = async () => { await pedir("/api/foto/limpar", {}); mostrarTrabalho({ estado: "livre" }); desenharPaineis(); };

/* ================================================================ mapa do voo */
const cv = $("#cv"), ctx = cv.getContext("2d");
let vista = { cx: 0, cy: 0, esc: 1 };   // esc: píxeis do ecrã por metro
let pairar = null;

function gsdFoto(f) { return f.alt_rel > 1 && f.focal35 && f.w ? f.alt_rel * DIAG35 / (f.focal35 * Math.hypot(f.w, f.h)) : null; }
function cantos(f) {
  const g = gsdFoto(f);
  if (!g || f.e == null || (f.inclinacao != null && f.inclinacao > -70)) return null;
  const psi = ((f.guinada ?? f.guinada_voo ?? 0) * Math.PI) / 180, s = Math.sin(psi), c = Math.cos(psi);
  return [[0, 0], [f.w, 0], [f.w, f.h], [0, f.h]].map(([u, v]) => {
    const dir = (u - f.w / 2) * g, fr = (f.h / 2 - v) * g;
    return [f.e + dir * c + fr * s, f.n - dir * s + fr * c];
  });
}
function dentroPoligono(x, y, p) {
  let d = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++)
    if ((p[i][1] > y) !== (p[j][1] > y) && x < ((p[j][0] - p[i][0]) * (y - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]) d = !d;
  return d;
}
const ecra = (x, y) => [cv.width / 2 + (x - vista.cx) * vista.esc, cv.height / 2 - (y - vista.cy) * vista.esc];
const mundo = (px, py) => [vista.cx + (px - cv.width / 2) / vista.esc, vista.cy - (py - cv.height / 2) / vista.esc];

function ajustar() {
  const xs = [], ys = [];
  for (const f of voo?.fotos || []) if (f.e != null) { xs.push(f.e); ys.push(f.n); }
  if (!xs.length) return;
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const m = Math.max(30, (voo.camara?.altura_tipica || 60) * 0.8);
  vista.cx = (x0 + x1) / 2; vista.cy = (y0 + y1) / 2;
  vista.esc = Math.min(cv.width / (x1 - x0 + 2 * m), cv.height / (y1 - y0 + 2 * m)) || 1;
}
function redimensionar() {
  const r = cv.getBoundingClientRect(), k = devicePixelRatio || 1;
  cv.width = Math.max(1, r.width * k); cv.height = Math.max(1, r.height * k);
  desenhar();
}

function desenhar() {
  const k = devicePixelRatio || 1;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, cv.width, cv.height);
  if (window.Fundo) window.Fundo.desenhar();          // satélite / mapa por baixo de tudo (voo_plano.js)
  const planear = !!window.Plano?.ativo();
  if (!voo && !planear) return;
  ctx.lineJoin = "round";
  // escala gráfica
  const alvo = 120 * k / vista.esc, p10 = 10 ** Math.floor(Math.log10(alvo));
  const passo = [1, 2, 5, 10].map((m) => m * p10).find((m) => m >= alvo * 0.6) || alvo;
  ctx.fillStyle = "#9aa3ab"; ctx.strokeStyle = "#9aa3ab"; ctx.lineWidth = k;
  const ex = cv.width - 20 * k - passo * vista.esc, ey = cv.height - 18 * k;
  ctx.beginPath(); ctx.moveTo(ex, ey - 4 * k); ctx.lineTo(ex, ey); ctx.lineTo(ex + passo * vista.esc, ey); ctx.lineTo(ex + passo * vista.esc, ey - 4 * k); ctx.stroke();
  ctx.font = `${12 * k}px Segoe UI, sans-serif`; ctx.textAlign = "center";
  ctx.fillText(`${passo >= 1 ? passo : passo.toFixed(2)} m`, ex + passo * vista.esc / 2, ey - 6 * k);
  if (planear) { window.Plano.desenhar(); return; }    // separador Planear: o mapa é do planeamento

  // áreas das fotos
  if ($("#ver-pegadas").checked || fotoSel) {
    for (const f of voo.fotos) {
      if (!$("#ver-pegadas").checked && f.nome !== fotoSel) continue;
      const c = cantos(f); if (!c) continue;
      ctx.beginPath(); c.forEach(([x, y], i) => { const [a, b] = ecra(x, y); i ? ctx.lineTo(a, b) : ctx.moveTo(a, b); }); ctx.closePath();
      const sel = f.nome === fotoSel;
      ctx.fillStyle = sel ? "rgba(242,194,0,.12)" : "rgba(242,194,0,.025)";
      ctx.strokeStyle = sel ? "rgba(242,194,0,.9)" : "rgba(242,194,0,.18)";
      ctx.lineWidth = (sel ? 2 : 1) * k; ctx.fill(); ctx.stroke();
    }
  }
  // percurso do voo, pela ordem das fotos
  const ord = voo.fotos.filter((f) => f.e != null);
  ctx.beginPath(); ord.forEach((f, i) => { const [a, b] = ecra(f.e, f.n); i ? ctx.lineTo(a, b) : ctx.moveTo(a, b); });
  ctx.strokeStyle = "rgba(242,194,0,.28)"; ctx.lineWidth = k; ctx.stroke();
  // pontos do projeto
  if ($("#ver-pontos").checked) {
    ctx.fillStyle = "#6f7881";
    for (const q of pontos) { const [a, b] = ecra(q.x, q.y); if (a > -5 && b > -5 && a < cv.width + 5 && b < cv.height + 5) ctx.fillRect(a - 1.5 * k, b - 1.5 * k, 3 * k, 3 * k); }
  }
  ctx.strokeStyle = "#fff"; ctx.lineWidth = 2 * k;
  for (const q of pontos) {
    if (!escolhidos.has(String(q.num)) && pairar?.ponto !== q) continue;
    const [a, b] = ecra(q.x, q.y); ctx.beginPath(); ctx.arc(a, b, 6 * k, 0, 7); ctx.stroke();
  }
  // fotos
  const naoAlinhadas = new Set(voo.estatisticas?.nao_alinhadas || []);
  for (const f of ord) {
    const [a, b] = ecra(f.e, f.n);
    if (naoAlinhadas.has(f.nome) && !f.excluida) {
      ctx.beginPath(); ctx.arc(a, b, (f.nome === fotoSel ? 5.5 : 4) * k, 0, 7);
      ctx.fillStyle = "#ff6b6b"; ctx.fill(); continue;
    }
    ctx.beginPath(); ctx.arc(a, b, (f.nome === fotoSel || f === pairar?.foto ? 5 : 3.2) * k, 0, 7);
    if (f.excluida) { ctx.strokeStyle = "#6f7881"; ctx.lineWidth = 1.5 * k; ctx.stroke(); }
    else { ctx.fillStyle = f.nome === fotoSel ? "#fff" : "#f2c200"; ctx.fill(); }
  }
  // apoio e verificação
  ctx.textAlign = "left"; ctx.font = `600 ${12 * k}px Segoe UI, sans-serif`;
  for (const p of voo.apoio.pontos) {
    if (!p.existe) continue;
    const [a, b] = ecra(p.x, p.y), r = 7 * k;
    ctx.beginPath();
    if (p.papel === "apoio") { ctx.moveTo(a, b - r); ctx.lineTo(a + r, b + r * 0.8); ctx.lineTo(a - r, b + r * 0.8); }
    else { ctx.moveTo(a, b - r); ctx.lineTo(a + r, b); ctx.lineTo(a, b + r); ctx.lineTo(a - r, b); }
    ctx.closePath();
    const cor = p.papel === "apoio" ? "#ff8a65" : "#4fc3f7";
    ctx.lineWidth = 2 * k; ctx.strokeStyle = cor; ctx.fillStyle = cor;
    p.marcas >= 2 ? ctx.fill() : ctx.stroke();
    ctx.fillStyle = "#e6e8ea"; ctx.strokeStyle = "rgba(18,22,26,.9)"; ctx.lineWidth = 3 * k;
    const t = `${p.num} (${p.marcas})`;
    ctx.strokeText(t, a + r + 3 * k, b + 4 * k); ctx.fillText(t, a + r + 3 * k, b + 4 * k);
  }
}

const apoioAberto = () => !document.querySelector('[role=tabpanel][data-aba="apoio"]').hidden && !$("#lateral").hasAttribute("data-recolhido");
function procurar(px, py) {
  const k = devicePixelRatio || 1;
  let melhor = null, dmin = 9 * k;
  for (const p of voo?.apoio.pontos || []) {
    if (!p.existe) continue;
    const [a, b] = ecra(p.x, p.y), d = Math.hypot(a - px, b - py);
    if (d < dmin + 3 * k) { dmin = d; melhor = { apoio: p }; }
  }
  if (melhor) return melhor;
  if (apoioAberto() && $("#ver-pontos").checked) {
    const ja = noVoo();
    for (const q of pontos) {
      if (ja.has(String(q.num))) continue;
      const [a, b] = ecra(q.x, q.y), d = Math.hypot(a - px, b - py);
      if (d < dmin) { dmin = d; melhor = { ponto: q }; }
    }
    if (melhor) return melhor;
  }
  for (const f of voo?.fotos || []) {
    if (f.e == null) continue;
    const [a, b] = ecra(f.e, f.n), d = Math.hypot(a - px, b - py);
    if (d < dmin) { dmin = d; melhor = { foto: f }; }
  }
  return melhor;
}

let arrasto = null;
cv.addEventListener("pointerdown", (e) => {
  if (window.Plano?.ativo() && window.Plano.agarrar(e)) { cv.setPointerCapture(e.pointerId); return; }
  arrasto = { x: e.offsetX, y: e.offsetY, cx: vista.cx, cy: vista.cy, moveu: false }; cv.setPointerCapture(e.pointerId); });
cv.addEventListener("pointermove", (e) => {
  const k = devicePixelRatio || 1;
  if (window.Plano?.ativo() && window.Plano.mover(e)) return;      // a arrastar um vértice
  if (arrasto) {
    const dx = e.offsetX - arrasto.x, dy = e.offsetY - arrasto.y;
    if (Math.hypot(dx, dy) > 3) arrasto.moveu = true;
    if (arrasto.moveu) { vista.cx = arrasto.cx - (dx * k) / vista.esc; vista.cy = arrasto.cy + (dy * k) / vista.esc; desenhar(); }
    return;
  }
  if (window.Plano?.ativo()) { window.Plano.pairar(e); return; }
  const h = procurar(e.offsetX * k, e.offsetY * k);
  const dica = $("#dica");
  if (h?.foto !== pairar?.foto || h?.apoio !== pairar?.apoio || h?.ponto !== pairar?.ponto) { pairar = h; desenhar(); }
  if (!h) { dica.hidden = true; cv.style.cursor = ""; return; }
  cv.style.cursor = "pointer";
  dica.hidden = false;
  dica.style.left = e.offsetX + 14 + "px"; dica.style.top = e.offsetY + 10 + "px";
  if (h.foto) dica.textContent = `${h.foto.nome} · ${h.foto.alt_rel != null ? num(h.foto.alt_rel, 1) + " m" : ""}${h.foto.excluida ? " · excluída" : ""}${(voo.estatisticas?.nao_alinhadas || []).includes(h.foto.nome) ? " · não alinhou" : ""}`;
  else if (h.ponto) dica.textContent = `${h.ponto.num} · ${h.ponto.desc || "—"} · ${h.ponto.origem || IDIOMA.t("sem origem")} · ` +
    (escolhidos.has(String(h.ponto.num)) ? IDIOMA.t("clique para tirar da escolha") : IDIOMA.t("clique para pôr na escolha"));
  else dica.textContent = (h.apoio.papel === "apoio" ? IDIOMA.t("Apoio {num}", { num: h.apoio.num }) : IDIOMA.t("Verificação {num}", { num: h.apoio.num })) +
    ` · ${h.apoio.desc || ""} · ` + IDIOMA.t("{n} fotos marcadas (clique para marcar)", { n: h.apoio.marcas });
});
cv.addEventListener("pointerup", (e) => {
  if (window.Plano?.ativo()) {
    if (window.Plano.largar(e)) return;
    const a = arrasto; arrasto = null;
    if (a && !a.moveu) window.Plano.clique(e);
    return;
  }
  const a = arrasto; arrasto = null;
  if (!a || a.moveu) return;
  const k = devicePixelRatio || 1;
  const h = procurar(e.offsetX * k, e.offsetY * k);
  if (h?.apoio) return abrirMarcar(h.apoio.num);
  if (h?.ponto) {
    const k = String(h.ponto.num);
    escolhidos.has(k) ? escolhidos.delete(k) : escolhidos.add(k);
    if (!visiveis().some((q) => String(q.num) === k)) { $("#ap-filtro").value = ""; $("#ap-origem").value = ""; }
    desenharEscolha(); desenhar();
    document.querySelector(`#ap-escolha input[data-num="${CSS.escape(k)}"]`)?.closest("label")?.scrollIntoView({ block: "nearest" });
    return;
  }
  mostrarFoto(h?.foto || null);
});
cv.addEventListener("pointerleave", () => { $("#dica").hidden = true; });
cv.addEventListener("wheel", (e) => {
  e.preventDefault();
  const k = devicePixelRatio || 1, [x, y] = mundo(e.offsetX * k, e.offsetY * k);
  vista.esc *= e.deltaY < 0 ? 1.2 : 1 / 1.2;
  const [x2, y2] = mundo(e.offsetX * k, e.offsetY * k);
  vista.cx += x - x2; vista.cy += y - y2;
  desenhar();
}, { passive: false });
$("#btn-ajustar").onclick = () => { ajustar(); desenhar(); };
$("#ver-pegadas").onchange = $("#ver-pontos").onchange = desenhar;

function mostrarFoto(f) {
  fotoSel = f?.nome || null;
  $("#cartao-foto").hidden = !f;
  desenhar();
  if (!f) return;
  $("#cf-img").src = "/api/foto/miniatura?" + Q({ voo: voo.id, foto: f.nome, lado: 512 });
  $("#cf-nome").textContent = f.nome;
  $("#cf-info").textContent = [f.data, f.alt_rel != null ? `altura ${num(f.alt_rel, 1)} m` : "",
    f.inclinacao != null ? IDIOMA.t("gimbal {g}°", { g: num(f.inclinacao, 0) }) : "", f.rtk === 50 ? IDIOMA.t("RTK fixo") : ""].filter(Boolean).join(" · ");
  $("#cf-excluir").textContent = f.excluida ? IDIOMA.t("Voltar a incluir") : IDIOMA.t("Excluir do processamento");
}
$("#cf-fechar").onclick = () => mostrarFoto(null);
$("#cf-excluir").onclick = async () => {
  const f = voo.fotos.find((x) => x.nome === fotoSel);
  if (!f) return;
  f.excluida = !f.excluida;
  try { await pedir("/api/foto/voo/opcoes", { projeto: PID, voo: voo.id, excluidas: voo.fotos.filter((x) => x.excluida).map((x) => x.nome) }); }
  catch (e) { estado(e.message, true); }
  mostrarFoto(f); desenharVoos(); desenharProcessar();
};

/* ================================================================ marcar um ponto de apoio nas fotos */
const mcv = $("#mk-cv"), mctx = mcv.getContext("2d");
let mk = null;   // { num, ponto, fotos, i, base, recorte, vista: {cx, cy, esc} }

async function abrirMarcar(n) {
  let d;
  try { d = await pedir("/api/foto/candidatas?" + Q({ voo: voo.id, num: n })); }
  catch (e) { estado(e.message, true); return; }
  if (!d.fotos.length) { estado(IDIOMA.t("O ponto {n} não aparece em nenhuma foto (pela posição prevista).", { n }), true); return; }
  mk = { num: String(n), ponto: d.ponto, fotos: d.fotos, i: -1, previsao: d.previsao };
  mostrarPrevisao();
  $("#marcar").hidden = false;
  $("#mk-tit").textContent = `Ponto ${n}`;
  $("#mk-sub").textContent = `${d.ponto.desc || ""} · E ${num(d.ponto.x, 3)} · N ${num(d.ponto.y, 3)} · Z ${num(d.ponto.z, 3)}`;
  const area = $("#mk-area").getBoundingClientRect(), k = devicePixelRatio || 1;
  mcv.width = area.width * k; mcv.height = area.height * k;
  listaMarcar();
  irFoto(0);
}
function listaMarcar() {
  const feitas = mk.fotos.filter((f) => f.marca).length;
  $("#mk-conta").textContent = IDIOMA.t("{a} de {n} fotos marcadas", { a: feitas, n: mk.fotos.length }) + (feitas < 3 ? " · " + IDIOMA.t("faça pelo menos 3") : "");
  $("#mk-lista").innerHTML = mk.fotos.map((f, i) => `<button class="mk-f${f.marca ? " feita" : ""}" data-i="${i}" aria-current="${i === mk.i}">
    <img loading="lazy" src="/api/foto/miniatura?${Q({ voo: voo.id, foto: f.foto, lado: 256 })}" alt=""><span>${esc(f.foto)}</span></button>`).join("");
  for (const b of document.querySelectorAll(".mk-f")) b.onclick = () => irFoto(+b.dataset.i);
}
function irFoto(i) {
  if (!mk) return;
  i = (i + mk.fotos.length) % mk.fotos.length;
  mk.i = i;
  const f = mk.fotos[i];
  mostrarInfo(f);
  for (const b of document.querySelectorAll(".mk-f")) b.setAttribute("aria-current", +b.dataset.i === i);
  document.querySelector(`.mk-f[data-i="${i}"]`)?.scrollIntoView({ block: "nearest" });
  mk.base = null; mk.recorte = null;
  // vista inicial: na marca, senão na posição prevista, a 1:1
  const c = f.marca ? [f.marca.u, f.marca.v] : f.u != null ? [f.u, f.v] : [f.w / 2, f.h / 2];
  mk.vista = { cx: c[0], cy: c[1], esc: 1 };
  const img = new Image();
  img.onload = () => { if (mk && mk.fotos[mk.i] === f) { mk.base = img; desenharMarcar(); pedirRecorte(); } };
  img.src = "/api/foto/miniatura?" + Q({ voo: voo.id, foto: f.foto, lado: 1600 });
  desenharMarcar();
}
let tRecorte = null;
function pedirRecorte() {
  clearTimeout(tRecorte);
  tRecorte = setTimeout(() => {
    if (!mk) return;
    const f = mk.fotos[mk.i], v = mk.vista;
    const escBase = mk.base ? mk.base.naturalWidth / f.w : 0;
    if (v.esc <= escBase * 1.05) { mk.recorte = null; desenharMarcar(); return; }   // a base chega
    const x0 = v.cx - mcv.width / 2 / v.esc, x1 = v.cx + mcv.width / 2 / v.esc;
    const y0 = v.cy - mcv.height / 2 / v.esc, y1 = v.cy + mcv.height / 2 / v.esc;
    const img = new Image(), pedido = { x0, y0, x1, y1 };
    img.onload = () => { if (mk && mk.fotos[mk.i] === f) { mk.recorte = { img, ...pedido }; desenharMarcar(); } };
    img.src = "/api/foto/recorte?" + Q({ voo: voo.id, foto: f.foto, x0, y0, x1, y1, w: Math.round(mcv.width), h: Math.round(mcv.height) });
  }, 120);
}
function desenharMarcar() {
  if (!mk) return;
  const k = devicePixelRatio || 1, f = mk.fotos[mk.i], v = mk.vista;
  const E = (u, w) => [mcv.width / 2 + (u - v.cx) * v.esc, mcv.height / 2 + (w - v.cy) * v.esc];
  mctx.setTransform(1, 0, 0, 1, 0, 0);
  mctx.fillStyle = "#0b0e11"; mctx.fillRect(0, 0, mcv.width, mcv.height);
  mctx.imageSmoothingEnabled = v.esc < 2;
  if (mk.base) { const [a, b] = E(0, 0); mctx.drawImage(mk.base, a, b, f.w * v.esc, f.h * v.esc); }
  if (mk.recorte) {
    const r = mk.recorte, X0 = Math.max(0, r.x0), Y0 = Math.max(0, r.y0), X1 = Math.min(f.w, r.x1), Y1 = Math.min(f.h, r.y1);
    const [a, b] = E(X0, Y0); mctx.drawImage(r.img, a, b, (X1 - X0) * v.esc, (Y1 - Y0) * v.esc);
  }
  if (!mk.base) { mctx.fillStyle = "#9aa3ab"; mctx.font = `${14 * k}px Segoe UI`; mctx.textAlign = "center"; mctx.fillText("A carregar a foto…", mcv.width / 2, mcv.height / 2); }
  // posição prevista
  if (f.u != null) {
    const [a, b] = E(f.u, f.v);
    mctx.setLineDash([6 * k, 5 * k]); mctx.lineWidth = 1.5 * k;
    mctx.strokeStyle = mk.previsao?.fonte && mk.previsao.fonte !== "gps" ? "rgba(127,209,139,.95)" : "rgba(79,195,247,.9)";
    mctx.beginPath(); mctx.arc(a, b, 40 * k, 0, 7); mctx.stroke(); mctx.setLineDash([]);
  }
  // onde o utilizador clicou, se a marca foi afinada: bolinha branca ligada à marca
  if (f.marca?.clique) {
    const [a, b] = E(f.marca.u, f.marca.v), [c, d] = E(f.marca.clique[0], f.marca.clique[1]);
    mctx.setLineDash([3 * k, 3 * k]); mctx.strokeStyle = "rgba(255,255,255,.8)"; mctx.lineWidth = 1 * k;
    mctx.beginPath(); mctx.moveTo(c, d); mctx.lineTo(a, b); mctx.stroke(); mctx.setLineDash([]);
    mctx.beginPath(); mctx.arc(c, d, 3.5 * k, 0, 7);
    mctx.fillStyle = "#fff"; mctx.strokeStyle = "#000"; mctx.lineWidth = 1.5 * k; mctx.fill(); mctx.stroke();
  }
  // marca
  if (f.marca) {
    const [a, b] = E(f.marca.u, f.marca.v), r = 14 * k;
    mctx.strokeStyle = "#000"; mctx.lineWidth = 4 * k;
    const cruz = () => { mctx.beginPath(); mctx.moveTo(a - r, b); mctx.lineTo(a - 4 * k, b); mctx.moveTo(a + 4 * k, b); mctx.lineTo(a + r, b);
      mctx.moveTo(a, b - r); mctx.lineTo(a, b - 4 * k); mctx.moveTo(a, b + 4 * k); mctx.lineTo(a, b + r); mctx.stroke();
      mctx.beginPath(); mctx.arc(a, b, r, 0, 7); mctx.stroke(); };
    cruz(); mctx.strokeStyle = "#f2c200"; mctx.lineWidth = 2 * k; cruz();
  }
  mctx.fillStyle = "rgba(18,22,26,.85)"; mctx.fillRect(0, 0, 260 * k, 24 * k);
  mctx.fillStyle = "#e6e8ea"; mctx.font = `${12 * k}px Segoe UI`; mctx.textAlign = "left";
  mctx.fillText(`${f.foto} · ${v.esc >= 1 ? num(v.esc, 1) + ":1" : "1:" + num(1 / v.esc, 1)}`, 8 * k, 16 * k);
  desenharCursor();
}
/* retícula e lupa: numa camada por cima da foto, redesenhada a cada movimento do rato */
const ccv = $("#mk-cursor"), cctx = ccv.getContext("2d");
let rato = null;                                   // posição do rato em píxeis do canvas
let lupa = (() => { try { return localStorage.getItem("foto:lupa") !== "0"; } catch { return true; } })();
function reticula(c, x, y, r, folga, k) {
  // braços com um vão no meio (o centro do alvo fica à vista): contorno preto por baixo, traço branco por cima
  const bracos = () => { c.beginPath();
    c.moveTo(x - r, y); c.lineTo(x - folga, y); c.moveTo(x + folga, y); c.lineTo(x + r, y);
    c.moveTo(x, y - r); c.lineTo(x, y - folga); c.moveTo(x, y + folga); c.lineTo(x, y + r); c.stroke(); };
  c.lineCap = "butt";
  c.strokeStyle = "rgba(0,0,0,.9)"; c.lineWidth = 3 * k; bracos();
  c.strokeStyle = "#fff"; c.lineWidth = 1 * k; bracos();
}
function desenharCursor() {
  if (ccv.width !== mcv.width || ccv.height !== mcv.height) { ccv.width = mcv.width; ccv.height = mcv.height; }
  cctx.setTransform(1, 0, 0, 1, 0, 0);
  cctx.clearRect(0, 0, ccv.width, ccv.height);
  if (!rato || !mk) return;
  const k = devicePixelRatio || 1, [x, y] = rato;
  if (lupa && !mkArr?.moveu) {
    const R = 75 * k, Z = 4, lado = (2 * R) / Z, d = 28 * k;
    let cx = x + d + R, cy = y - d - R;              // em cima à direita do cursor; vira se não couber
    if (cx + R > ccv.width) cx = x - d - R;
    if (cy - R < 0) cy = y + d + R;
    cctx.save();
    cctx.beginPath(); cctx.arc(cx, cy, R, 0, 7); cctx.clip();
    cctx.fillStyle = "#0b0e11"; cctx.fillRect(cx - R, cy - R, 2 * R, 2 * R);
    cctx.imageSmoothingEnabled = false;              // píxeis nítidos: vê-se onde está o centro
    cctx.drawImage(mcv, x - lado / 2, y - lado / 2, lado, lado, cx - R, cy - R, 2 * R, 2 * R);
    reticula(cctx, cx, cy, R * 0.85, Z * 1.5 * k, k);
    cctx.restore();
    cctx.beginPath(); cctx.arc(cx, cy, R, 0, 7);
    cctx.strokeStyle = "#000"; cctx.lineWidth = 3 * k; cctx.stroke();
    cctx.strokeStyle = "#f2c200"; cctx.lineWidth = 1.5 * k; cctx.stroke();
    cctx.font = `600 ${11 * k}px Segoe UI, sans-serif`; cctx.textAlign = "center";
    cctx.fillStyle = "rgba(18,22,26,.85)"; cctx.fillRect(cx - 18 * k, cy + R - 18 * k, 36 * k, 15 * k);
    cctx.fillStyle = "#e6e8ea"; cctx.fillText(`×${Z}`, cx, cy + R - 7 * k);
  }
  reticula(cctx, x, y, 18 * k, 5 * k, k);
}
mcv.addEventListener("pointermove", (e) => { const k = devicePixelRatio || 1; rato = [e.offsetX * k, e.offsetY * k]; desenharCursor(); });
mcv.addEventListener("pointerleave", () => { rato = null; desenharCursor(); });

let mkArr = null;
mcv.addEventListener("pointerdown", (e) => { mkArr = { x: e.offsetX, y: e.offsetY, cx: mk.vista.cx, cy: mk.vista.cy, moveu: false }; mcv.setPointerCapture(e.pointerId); });
mcv.addEventListener("pointermove", (e) => {
  if (!mkArr) return;
  const k = devicePixelRatio || 1, dx = e.offsetX - mkArr.x, dy = e.offsetY - mkArr.y;
  if (Math.hypot(dx, dy) > 3) mkArr.moveu = true;
  if (mkArr.moveu) { mk.vista.cx = mkArr.cx - dx * k / mk.vista.esc; mk.vista.cy = mkArr.cy - dy * k / mk.vista.esc; desenharMarcar(); pedirRecorte(); }
});
mcv.addEventListener("pointerup", (e) => {
  const a = mkArr; mkArr = null;
  if (!a || a.moveu || !mk) return;
  const k = devicePixelRatio || 1, v = mk.vista, f = mk.fotos[mk.i];
  const u = v.cx + (e.offsetX * k - mcv.width / 2) / v.esc, w = v.cy + (e.offsetY * k - mcv.height / 2) / v.esc;
  if (u < 0 || w < 0 || u > f.w || w > f.h) return;
  if (afinarLigado && !e.shiftKey) marcarAfinado(f, u, w);
  else { ultimoAviso = null; marcar(f, u, w); }
});
function reporClique() {
  const f = mk?.fotos[mk.i];
  if (f?.marca?.clique) { ultimoAviso = null; marcar(f, f.marca.clique[0], f.marca.clique[1]); }
}
$("#mk-repor").onclick = reporClique;
mcv.addEventListener("wheel", (e) => {
  e.preventDefault();
  const k = devicePixelRatio || 1, v = mk.vista;
  const u = v.cx + (e.offsetX * k - mcv.width / 2) / v.esc, w = v.cy + (e.offsetY * k - mcv.height / 2) / v.esc;
  v.esc = Math.min(16, Math.max(0.03, v.esc * (e.deltaY < 0 ? 1.25 : 0.8)));
  v.cx = u - (e.offsetX * k - mcv.width / 2) / v.esc; v.cy = w - (e.offsetY * k - mcv.height / 2) / v.esc;
  desenharMarcar(); pedirRecorte();
}, { passive: false });

/* Depois de cada marca, o servidor refaz a previsão nas outras fotos (modelo_marcas: escala da altura e
   desvio do GPS aprendidos com as marcas do voo). Atualiza-se a posição prevista sem mudar a ordem. */
async function atualizarPrevisoes() {
  if (!mk) return;
  let d;
  try { d = await pedir("/api/foto/candidatas?" + Q({ voo: voo.id, num: mk.num })); } catch { return; }
  if (!mk || String(d.num) !== mk.num) return;
  const novas = new Map(d.fotos.map((f) => [f.foto, f]));
  for (const f of mk.fotos) {
    const n = novas.get(f.foto);
    if (n) { f.u = n.u; f.v = n.v; novas.delete(f.foto); }
  }
  for (const n of novas.values()) mk.fotos.push(n);   // fotos que a previsão nova põe dentro do enquadramento
  mk.previsao = d.previsao;
  listaMarcar(); mostrarPrevisao(); desenharMarcar();
}
function mostrarPrevisao() {
  const p = mk?.previsao || {}, el = $("#mk-prev");
  const esc_ = p.escala && Math.abs(p.escala - 1) > 0.005 ? " · " + IDIOMA.t("escala {e}", { e: num(p.escala, 3) }) : "";
  const gps = p.desvio_gps_m != null ? " · " + IDIOMA.t("GPS das fotos desviado {d} m", { d: num(p.desvio_gps_m, 1) }) : "";
  el.textContent = p.fonte === "marcas" ? IDIOMA.t("Previsão pelas marcas deste ponto ({n})", { n: p.marcas }) + `${esc_}${gps}`
    : p.fonte === "outros_pontos" ? IDIOMA.t("Previsão pelas marcas dos outros pontos ({n})", { n: p.marcas_voo }) + `${esc_}${gps}`
    : IDIOMA.t("Previsão pelo GPS das fotos (melhora depois das primeiras marcas)");
  el.className = "sub " + (p.fonte && p.fonte !== "gps" ? "prev-ok" : "");
}
async function marcar(f, u, v, clique = null) {
  try {
    const r = await pedir("/api/foto/marca", { projeto: PID, voo: voo.id, num: mk.num, foto: f.foto, u, v, clique, apagar: u == null });
    f.marca = r.marcas.find((m) => m.foto === f.foto) || null;
    atualizarPrevisoes();
    listaMarcar(); desenharMarcar(); mostrarInfo(f);
  } catch (e) { estado(e.message, true); }
}

/* afinar no centro do alvo de xadrez (alvo_centro.py, no servidor) */
let afinarLigado = (() => { try { return localStorage.getItem("foto:afinar") !== "0"; } catch { return true; } })();
$("#mk-afinar").checked = afinarLigado;
$("#mk-afinar").onchange = () => { afinarLigado = $("#mk-afinar").checked; try { localStorage.setItem("foto:afinar", afinarLigado ? "1" : "0"); } catch {} };
let ultimoAviso = null;     // { foto, texto } da última tentativa que não afinou
function mostrarInfo(f) {
  const el = $("#mk-info"), m = f?.marca;
  el.className = "mk-info";
  if (ultimoAviso && ultimoAviso.foto === f?.foto) { el.textContent = ultimoAviso.texto; el.classList.add("aviso"); }
  else if (m?.clique) {
    const d = Math.hypot(m.u - m.clique[0], m.v - m.clique[1]);
    el.textContent = IDIOMA.t("Afinado no centro (movido {d} px)", { d: num(d, 1) }); el.classList.add("ok");
  } else el.textContent = m ? IDIOMA.t("Marcado onde clicou") : "";
  $("#mk-repor").hidden = !m?.clique;
}
async function marcarAfinado(f, u, v) {
  ultimoAviso = null;
  let r;
  try { r = await pedir("/api/foto/afinar", { projeto: PID, voo: voo.id, foto: f.foto, u, v }); }
  catch (e) { r = { ok: false, motivo: e.message }; }
  if (r.ok) return marcar(f, r.u, r.v, [u, v]);
  ultimoAviso = { foto: f.foto, texto: (r.motivo || IDIOMA.t("Não afinou.")) + " " + IDIOMA.t("Ficou onde clicou.") };
  return marcar(f, u, v);
}
$("#mk-ant").onclick = () => irFoto(mk.i - 1);
$("#mk-seg").onclick = () => irFoto(mk.i + 1);
$("#mk-apagar").onclick = () => { const f = mk.fotos[mk.i]; if (f.marca) marcar(f, null, null); };
async function fecharMarcar() { mk = null; $("#marcar").hidden = true; await abrirVoo(voo.id, true); }
$("#mk-fechar").onclick = fecharMarcar;
$("#mk-outro").onclick = async () => {
  const l = voo.apoio.pontos.filter((p) => p.existe);
  const i = l.findIndex((p) => String(p.num) === mk.num);
  const prox = l.slice(i + 1).concat(l.slice(0, i)).find((p) => p.marcas < 3) || l[(i + 1) % l.length];
  await abrirVoo(voo.id, true);
  if (prox) abrirMarcar(prox.num);
};
document.addEventListener("keydown", (e) => {
  if (!mk || e.target.closest("input, select, textarea")) return;
  if (e.key === "ArrowRight") irFoto(mk.i + 1);
  else if (e.key === "ArrowLeft") irFoto(mk.i - 1);
  else if (e.key === "Delete") $("#mk-apagar").click();
  else if ((e.ctrlKey || e.metaKey) && (e.key === "z" || e.key === "Z")) reporClique();
  else if (e.key === "f" || e.key === "F") {          // afinar outra vez a marca desta foto (a partir do clique)
    const f = mk.fotos[mk.i];
    if (f.marca) marcarAfinado(f, ...(f.marca.clique || [f.marca.u, f.marca.v]));
  }
  else if (e.key === "Escape") fecharMarcar();
  else if (e.key === "l" || e.key === "L") { lupa = !lupa; try { localStorage.setItem("foto:lupa", lupa ? "1" : "0"); } catch {} desenharCursor(); }
  else if (e.key === "+" || e.key === "-") { mk.vista.esc *= e.key === "+" ? 1.5 : 1 / 1.5; desenharMarcar(); pedirRecorte(); }
  else return;
  e.preventDefault();
});

/* ================================================================ arranque */
new ResizeObserver(redimensionar).observe(cv);
new ResizeObserver(() => {
  if (!mk) return;
  const r = $("#mk-area").getBoundingClientRect(), k = devicePixelRatio || 1;
  mcv.width = r.width * k; mcv.height = r.height * k; desenharMarcar(); pedirRecorte();
}).observe($("#mk-area"));
carregar();
