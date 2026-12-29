// picker.js — Ferramenta de pick de pontos codificados para o Potree
// v1.2: desfazer/refazer a sério (pilha de ações), pontos importados protegidos, mover só com Alt
// v1.3: cota inteligente por código (exata, mediana do solo, mais baixa, mais alta num raio)
// v1.4: junção com o chat dos grupos (visualização, filtro e seleção por grupos para o visualizador_grupos.js)
// Fica em C:\nuvem\app\ e é incluído no visualizador.html, depois do codigos.js.

(function () {
  "use strict";

  // ================== CONFIGURAÇÃO ==================
  // Os códigos vêm do codigos.js; esta lista só é usada se ele faltar.
  const CODIGOS = window.CODIGOS_PICKER || [
    { tecla: "1", codigo: "MF", nome: IDIOMA.t("Meio-fio") },
    { tecla: "2", codigo: "PV", nome: IDIOMA.t("Poço de visita") },
    { tecla: "3", codigo: "CX", nome: IDIOMA.t("Caixa") },
    { tecla: "4", codigo: "MU", nome: IDIOMA.t("Muro") },
    { tecla: "5", codigo: "PO", nome: IDIOMA.t("Poste") },
    { tecla: "6", codigo: "AR", nome: IDIOMA.t("Árvore") },
    { tecla: "7", codigo: "VE", nome: IDIOMA.t("Vedação") },
    { tecla: "8", codigo: "TN", nome: IDIOMA.t("Terreno natural") },
  ];
  // Origens possíveis (vêm da biblioteca de códigos, através do codigos.js gerado pelo servidor)
  const ORIGENS = window.ORIGENS_PICKER || ["Drone", "SLAM", "LiDAR estático", "GNSS", "Estação total", "Keypoints", "CSV"];
  // Regras de cota por código (biblioteca → codigos.js). Ganha a primeira que encaixa; "*" é o geral.
  const COTAS = window.COTA_PICKER || [];
  const NOMES_MODO = { exato: IDIOMA.t("cota exata"), solo: IDIOMA.t("mediana do solo"), baixo: IDIOMA.t("mais baixa"), alto: IDIOMA.t("mais alta") };
  const MIN_PONTOS_COTA = 3;
  const TOL_APOIO = 0.05;   // mais baixa/alta: o ponto tem de ter mais 2 a menos disto na vertical
  const NUMERO_INICIAL = 50000;
  const CASAS_DECIMAIS = 3;
  // Os pontos ficam guardados no servidor a cada alteração (num projeto em C:\nuvem\projetos,
  // numa nuvem avulsa em C:\nuvem\dados\<nuvem>.pontos.json) e, como cópia, no navegador.
  const PARAMS = new URLSearchParams(location.search);
  const PROJETO = PARAMS.get("projeto");
  const NUVEM = PARAMS.get("nuvem") || location.pathname;
  const CHAVE = PROJETO ? "picker_projeto_" + PROJETO : "picker_" + NUVEM;
  const NOME_NUVEM = PROJETO || NUVEM.replace(/^.*\//, "").replace(/\.copc\.laz$|\.laz$|\.las$/i, "");
  let temporizadorServidor = null;
  // ==================================================

  let pontos = []; // { num, x, y, z, desc, nuvem, origem, exportado, sel }
  // nuvem = ficheiro onde o ponto foi pickado; origem = tipo (Drone, SLAM...), num campo à parte da descrição.
  // Cada nuvem tem uma origem; os pontos novos herdam-na.
  let origensNuvem = {}; // { "c237_rpas.copc.laz": "Drone" }
  // Grupos de pontos do projeto (avaliados no servidor, ver grupos.py)
  const grupos = { lista: [], ativos: new Set(), conhecidos: new Set() };
  try { grupos.ativos = new Set(JSON.parse(localStorage.getItem("picker_grupos_" + (PROJETO || "")) || "[]")); } catch (e) {}
  grupos.fora = new Set();   // grupos escondidos (caixa desmarcada); "ativos" é o "ver só estes"
  try { grupos.fora = new Set(JSON.parse(localStorage.getItem("picker_grupos_fora_" + (PROJETO || "")) || "[]")); } catch (e) {}
  let arquivo = []; // lotes guardados à parte: { id, nome, criado_em, pontos: [...] }
  const MAX_LISTA = 300;   // linhas na lista do painel (os mais recentes); o resto continua guardado
  const camada = { cv: null, ctx: null, chave: "", sujo: true, arrasto: null, sobre: null, ecra: [] };
  let proximoNumero = NUMERO_INICIAL;
  // o Visualizador abre com o pick desligado: quem só quer ver não cria pontos sem querer (no Registo continua ligado)
  let modoPick = false, avisouPick = false;
  let cotaForcada = "";   // "" = regra do código; senão um modo para toda a sessão
  let mostrarRotulos = true;
  // visualização dos pontos (separador Pontos): tamanho, conteúdo dos rótulos e cor
  const CHAVE_VIS = "picker_vis_" + (new URLSearchParams(location.search).get("projeto") || new URLSearchParams(location.search).get("nuvem") || "");
  const vis = { tam: 4, num: true, desc: true, cota: false, corPor: "grupo" };
  try { Object.assign(vis, JSON.parse(localStorage.getItem(CHAVE_VIS) || "{}")); } catch (e) {}
  const PALETA = ["#f2c200", "#4fc3f7", "#ff8a65", "#81c784", "#ba68c8", "#e57373", "#4db6ac", "#fff176", "#9575cd", "#f06292", "#a1887f", "#90a4ae"];
  const coresChave = new Map();
  const corChave = (k) => { if (!coresChave.has(k)) coresChave.set(k, PALETA[coresChave.size % PALETA.length]); return coresChave.get(k); };
  let busca = "";
  let formato = lerFormato(); // PNEZD ou PENZD
  let Vec3 = null; // classe Vector3 do three.js, obtida da câmera do Potree
  // Desfazer/refazer: cada ação guarda como se desfaz e como se refaz (só nesta sessão)
  const historico = { desfazer: [], refazer: [] };
  const MAX_HISTORICO = 200;

  function esperarViewer() {
    if (window.viewer && window.viewer.renderer && window.viewer.scene && window.Potree) {
      iniciar();
    } else {
      setTimeout(esperarViewer, 200);
    }
  }
  esperarViewer();

  function iniciar() {
    Vec3 = viewer.scene.getActiveCamera().position.constructor;
    registrarRecente();
    criarPainel();
    criarCamada();
    restaurar().finally(carregarGrupos);   // só depois dos pontos: o filtro precisa de saber quais já existem
    setInterval(renderOrigens, 1500);   // as nuvens entram na cena depois do picker

    // Um clique sem arrastar = pick. Arrastar continua a navegar normalmente.
    const canvas = viewer.renderer.domElement;
    let inicio = null;
    canvas.addEventListener("mousedown", (e) => {
      if (e.button === 0) inicio = { x: e.clientX, y: e.clientY };
    });
    canvas.addEventListener("mouseup", (e) => {
      if (e.button !== 0 || !inicio) return;
      const moveu = Math.hypot(e.clientX - inicio.x, e.clientY - inicio.y);
      inicio = null;
      if (e.altKey) return;   // Alt é para mover pontos, nunca cria um

      // window.pickerPausado: outra ferramenta (ex.: correções) está a usar os cliques
      if (modoPick && !window.pickerPausado && moveu <= 4) pickar(e);
      else if (!modoPick && !avisouPick && !window.pickerPausado && moveu <= 4) { avisouPick = true; aviso(IDIOMA.t("O pick está desligado. Para marcar pontos, ligue-o na barra de cima (ou tecla P)."), 6000); }
    });
    document.addEventListener("keydown", aoTeclar);
  }

  // ---------- Pick ----------
  function pickar(e) {
    const desc = el("pk-desc").value.trim();
    if (!desc) {
      aviso(IDIOMA.t("Escolha um código ou escreva uma descrição antes de pickar."));
      return;
    }
    const rect = viewer.renderer.domElement.getBoundingClientRect();
    const mouse = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    const camera = viewer.scene.getActiveCamera();
    // Só as camadas ligadas são pickáveis; as auxiliares (ex.: keypoints) nunca
    const nuvens = viewer.scene.pointclouds.filter((pc) => pc.visible && !pc.ignorarPick);
    if (!nuvens.length) {
      aviso(IDIOMA.t("Não há nenhuma camada ligada para pickar."));
      return;
    }
    const hit = Potree.Utils.getMousePointCloudIntersection(
      mouse, camera, viewer, nuvens, { pickClipped: true }
    );
    if (!hit) {
      aviso(IDIOMA.t("Nenhum ponto da nuvem sob o cursor."));
      return;
    }
    const regra = regraAtiva(desc, e.shiftKey);
    const c = calcularCota(hit.location.x, hit.location.y, hit.location.z, regra);
    if (criarPonto(hit.location.x, hit.location.y, c.z, hit.pointcloud ? hit.pointcloud.name : "")) {
      const p = pontos[pontos.length - 1];
      aviso(`${p.num} ${p.desc} · ${textoCota(c)}`, 6000);
    }
  }

  // ---------- Cota inteligente ----------
  function wildcard(p) {
    let r = "";
    for (const ch of String(p).toUpperCase()) r += ch === "*" ? ".*" : ch === "?" ? "." : ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    return new RegExp("^" + r + "$");
  }
  const regexCotas = COTAS.map((r) => ({ ...r, re: (r.codigos || []).map(wildcard) }));
  function regraDoCodigo(desc) {
    const cod = (String(desc).trim().split(/\s+/)[0] || "").toUpperCase();
    const r = regexCotas.find((x) => x.re.some((re) => re.test(cod)));
    return r ? { modo: r.modo, raio: +r.raio || 0.15, nome: r.nome } : { modo: "exato", raio: 0.15, nome: "" };
  }
  // shift: Shift+clique força a cota exata
  function regraAtiva(desc, shift) {
    const r = regraDoCodigo(desc);
    if (shift) return { ...r, modo: "exato", porque: "Shift" };
    if (cotaForcada) return { ...r, modo: cotaForcada, porque: "forçada" };
    return r;
  }

  // Classes desligadas no visualizador não entram nas contas (ex.: vegetação escondida)
  function classeOculta() {
    const cl = viewer.classifications || {};
    const def = cl.DEFAULT && cl.DEFAULT.visible === false;
    return (c) => { const o = cl[c]; return o ? o.visible === false : def; };
  }

  // Pontos já carregados (de todas as camadas pickáveis ligadas) dentro de um raio horizontal.
  // Usa os nós em memória do Potree: apanha também os pontos escondidos atrás de outros
  // (solo debaixo da copa), coisa que o pick normal, que só vê o que está à frente, não faz.
  function pontosNoRaio(cx, cy, raio) {
    const zs = [], cls = [], oculta = classeOculta(), r2 = raio * raio;
    for (const pc of viewer.scene.pointclouds) {
      if (!pc.visible || pc.ignorarPick || !pc.visibleNodes) continue;
      const mp = pc.matrixWorld && pc.matrixWorld.elements;
      for (const node of pc.visibleNodes) {
        const gn = node.geometryNode, sn = node.sceneNode;
        const geo = gn && gn.geometry, pos = geo && geo.attributes && geo.attributes.position;
        if (!pos || !sn || !sn.matrixWorld) continue;
        const bb = gn.boundingBox;
        if (bb && mp) {   // caixa do nó (referencial da nuvem) → mundo; só interessa o XY
          const x0 = mp[0] * bb.min.x + mp[12], x1 = mp[0] * bb.max.x + mp[12];
          const y0 = mp[5] * bb.min.y + mp[13], y1 = mp[5] * bb.max.y + mp[13];
          const dx = Math.max(Math.min(x0, x1) - cx, 0, cx - Math.max(x0, x1));
          const dy = Math.max(Math.min(y0, y1) - cy, 0, cy - Math.max(y0, y1));
          if (dx * dx + dy * dy > r2) continue;
        }
        const m = sn.matrixWorld.elements, a = pos.array, n = pos.count ?? a.length / 3;
        const ca = geo.attributes.classification ? geo.attributes.classification.array : null;
        for (let i = 0; i < n; i++) {
          const lx = a[3 * i], ly = a[3 * i + 1], lz = a[3 * i + 2];
          const wx = m[0] * lx + m[4] * ly + m[8] * lz + m[12] - cx;
          const wy = m[1] * lx + m[5] * ly + m[9] * lz + m[13] - cy;
          if (wx * wx + wy * wy > r2) continue;
          const c = ca ? ca[i] : 0;
          if (ca && oculta(c)) continue;
          zs.push(m[2] * lx + m[6] * ly + m[10] * lz + m[14]); cls.push(c);
        }
      }
    }
    return { zs, cls };
  }
  // Mais baixa (ou alta) "apoiada": o primeiro ponto, a contar de baixo (ou de cima), que tem pelo
  // menos mais 2 pontos a menos de TOL_APOIO na vertical. Os pontos soltos de ruído ficam de fora.
  function extremoApoiado(v, alto) {
    const s = Float64Array.from(v).sort();
    if (alto) s.reverse();
    for (let i = 0; i + 2 < s.length; i++) if (Math.abs(s[i + 2] - s[i]) <= TOL_APOIO) return { z: s[i], soltos: i };
    return null;
  }
  function extremo(zs, alto, nota) {
    const e = extremoApoiado(zs, alto);
    if (e) return { z: e.z, soltos: e.soltos, nota };
    return { z: percentil(zs, alto ? 0.95 : 0.05), soltos: 0, nota: [nota, IDIOMA.t("pontos muito espaçados, usado o percentil {p}", { p: alto ? 95 : 5 })].filter(Boolean).join("; ") };
  }
  function percentil(v, q) {
    const s = Float64Array.from(v).sort(), k = (s.length - 1) * q, i = Math.floor(k);
    return i + 1 < s.length ? s[i] + (s[i + 1] - s[i]) * (k - i) : s[i];
  }
  // Devolve { z, modo, raio, n, zClicada, nota }. Se houver poucos pontos, alarga o raio uma vez;
  // se ainda assim não chegar, fica a cota exata e diz porquê.
  function calcularCota(x, y, zClicada, regra) {
    const base = { z: zClicada, modo: "exato", raio: 0, n: 1, zClicada, nota: regra.porque === "Shift" ? "Shift+clique" : "" };
    if (!regra || regra.modo === "exato") return base;
    let nota = "";
    for (const raio of [regra.raio, regra.raio * 2]) {
      const { zs, cls } = pontosNoRaio(x, y, raio);
      if (raio > regra.raio) nota = IDIOMA.t("raio alargado");
      if (regra.modo === "solo") {
        const solo = zs.filter((z, i) => cls[i] === 2);
        if (solo.length >= MIN_PONTOS_COTA) return { z: percentil(solo, 0.5), modo: "solo", raio, n: solo.length, zClicada, nota };
        if (raio > regra.raio && zs.length >= MIN_PONTOS_COTA)   // sem solo classificado: a mais baixa
          return { ...extremo(zs, false, IDIOMA.t("sem solo classificado, usada a mais baixa")), modo: "baixo", raio, n: zs.length, zClicada };
        continue;
      }
      if (zs.length >= MIN_PONTOS_COTA)
        return { ...extremo(zs, regra.modo === "alto", nota), modo: regra.modo, raio, n: zs.length, zClicada };
    }
    return { ...base, nota: IDIOMA.t("poucos pontos à volta, ficou a cota exata") };
  }
  function textoCota(c) {
    const f = (v, d = 3) => IDIOMA.num(v, d);
    if (c.modo === "exato") return `Z ${f(c.z)} (` + IDIOMA.t("cota exata") + `${c.nota ? "; " + c.nota : ""})`;
    const dz = c.z - c.zClicada;
    return `Z ${f(c.z)}: ` + IDIOMA.t("{modo} de {n} pts num raio de {r} m", { modo: NOMES_MODO[c.modo], n: c.n, r: f(c.raio, 2) }) +
      " (" + IDIOMA.t("{dz} face ao ponto clicado", { dz: (dz >= 0 ? "+" : "−") + f(Math.abs(dz)) }) + ")" +
      (c.soltos ? "; " + (c.soltos === 1 ? IDIOMA.t("1 ponto solto ignorado") : IDIOMA.t("{n} pontos soltos ignorados", { n: c.soltos })) : "") + (c.nota ? `; ${c.nota}` : "");
  }

  // Cria um ponto com a descrição ativa. Usado pelo clique na nuvem e por outras
  // ferramentas (ex.: janela de corte) através de window.picker.adicionar.
  function criarPonto(x, y, z, nuvem) {
    const desc = el("pk-desc").value.trim();
    if (!desc) {
      aviso(IDIOMA.t("Escolha um código ou escreva uma descrição antes de pickar."));
      return false;
    }
    while (pontos.some((p) => p.num === proximoNumero)) proximoNumero++;
    nuvem = nuvem || "";
    const p = { num: proximoNumero, x, y, z, desc, nuvem, origem: origemDaNuvem(nuvem) };
    adicionarPonto(p);
    proximoNumero++;
    registar({
      nome: `criar ${p.num} ${p.desc}`,
      desfazer() { removerPonto(p); if (proximoNumero === p.num + 1) proximoNumero = p.num; },
      refazer() { adicionarPonto(p); if (proximoNumero <= p.num) proximoNumero = p.num + 1; },
    });
    salvar();
    atualizarTela();
    return true;
  }

  window.picker = {
    // as outras ferramentas passam a nuvem em p.nuvem (ou, nas versões antigas, em p.origem)
    adicionar: (p) => criarPonto(p.x, p.y, p.z, p.nuvem ?? p.origem),
    pontos: () => pontos.map(({ num, x, y, z, desc }) => ({ num, x, y, z, desc })),
    descricao: () => el("pk-desc").value.trim(),
    // usados pelo separador Grupos (visualizador_grupos.js)
    selecionadosNums: () => selecionados().map((p) => String(p.num)),
    selecionarNums: (nums) => { const n = new Set(nums.map(String)); pontos.forEach((p) => (p.sel = n.has(String(p.num)))); camada.sujo = true; atualizarTela(); return selecionados().length; },
    enquadrarNums: (nums) => { const n = new Set(nums.map(String)); enquadrar(pontos.filter((p) => n.has(String(p.num)))); },
    recarregarGrupos: () => carregarGrupos(),
    gruposAtivos: () => [...grupos.ativos],
    definirAtivos: (ids) => { grupos.ativos = new Set(ids); try { localStorage.setItem("picker_grupos_" + PROJETO, JSON.stringify([...grupos.ativos])); } catch (e) {} camada.sujo = true; renderGrupos(); },
    mostraGrupo: (id) => mostraGrupo(id),
    mudarGrupo: (id, on) => mudarGrupo(id, on),
    soGrupo: (id) => { grupos.ativos = new Set(grupos.ativos.size === 1 && grupos.ativos.has(id) ? [] : [id]); guardarFiltro(); },
    pontosVisiveis: () => pontos.filter((p) => corDoPonto(p) !== null).map(({ num, x, y, z, desc }) => ({ num, x, y, z, desc })),
    visivel: () => pontos.filter((p) => corDoPonto(p) !== null).length,
    total: () => pontos.length,
    vis: () => ({ ...vis }),
    definirVis: (o) => { Object.assign(vis, o); try { localStorage.setItem(CHAVE_VIS, JSON.stringify(vis)); } catch (e) {} camada.sujo = true; },
    aviso: (t) => aviso(t),
  };

  // Antes, cada ponto era uma "medição" do Potree, que traz várias etiquetas internas, cada uma com
  // a sua imagem na memória gráfica: com ~1500 pontos a janela ficava sem memória. Agora todos os
  // pontos e rótulos são desenhados numa única camada 2D por cima do 3D, que custa quase nada.
  function adicionarPonto(p) {
    pontos.push(p);
    camada.sujo = true;
  }

  function removerPonto(p) {
    pontos = pontos.filter((q) => q !== p);
    camada.sujo = true;
  }

  // Tira vários pontos de uma vez e devolve onde estavam, para os repor no mesmo sítio da lista
  function tirarPontos(lista) {
    const s = new Set(lista), itens = [];
    pontos.forEach((p, i) => { if (s.has(p)) itens.push({ p, i }); });
    pontos = pontos.filter((p) => !s.has(p));
    camada.sujo = true;
    return itens;
  }
  function reporItens(itens) {
    for (const { p, i } of [...itens].sort((a, b) => a.i - b.i)) pontos.splice(Math.min(i, pontos.length), 0, p);
    camada.sujo = true;
  }

  // Pontos importados (GNSS, estação total… vindos de CSV na página do projeto): no visualizador
  // só se veem, exportam e selecionam. Não se movem, não se apagam e não mudam de descrição aqui.
  const protegido = (p) => !!(p && p.fonte);
  const nomeFonte = (p) => String(p.fonte || "").replace(/^csv:/, "");

  // ---------- Desfazer / refazer ----------
  function registar(acao) {
    historico.desfazer.push(acao);
    if (historico.desfazer.length > MAX_HISTORICO) historico.desfazer.shift();
    historico.refazer = [];
  }
  function desfazer() {
    const a = historico.desfazer.pop();
    if (!a) { aviso(IDIOMA.t("Não há nada para desfazer.")); return; }
    a.desfazer();
    historico.refazer.push(a);
    salvar(); atualizarTela();
    aviso(IDIOMA.t("Desfeito: {nome}.", { nome: a.nome }));
  }
  function refazer() {
    const a = historico.refazer.pop();
    if (!a) { aviso(IDIOMA.t("Não há nada para refazer.")); return; }
    a.refazer();
    historico.desfazer.push(a);
    salvar(); atualizarTela();
    aviso(IDIOMA.t("Refeito: {nome}.", { nome: a.nome }));
  }

  // ---------- Camada leve dos pontos (por cima do 3D) ----------
  function criarCamada() {
    const alvo = viewer.renderer.domElement;
    const cv = document.createElement("canvas");
    cv.id = "pk-camada";
    cv.style.cssText = "position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:1;";
    alvo.parentElement.appendChild(cv);
    camada.cv = cv; camada.ctx = cv.getContext("2d");
    const v = new Vec3(0, 0, 0);
    (function ciclo() {
      requestAnimationFrame(ciclo);
      const cam = viewer.scene.getActiveCamera(), r = alvo.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
      const chave = cam.matrixWorld.elements.join(",") + "|" + cam.projectionMatrix.elements.join(",") + "|" + r.width + "x" + r.height;
      if (chave === camada.chave && !camada.sujo) return;
      camada.chave = chave; camada.sujo = false;
      if (cv.width !== Math.round(r.width * dpr) || cv.height !== Math.round(r.height * dpr)) {
        cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr);
      }
      const g = camada.ctx;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, r.width, r.height);
      const visiveis = [];
      for (const p of pontos) {
        if (corDoPonto(p) === null) continue;   // escondido pelo filtro de grupos
        v.set(p.x, p.y, p.z).project(cam);
        if (v.z < -1 || v.z > 1 || v.x < -1.05 || v.x > 1.05 || v.y < -1.05 || v.y > 1.05) continue;
        visiveis.push([p, (v.x + 1) / 2 * r.width, (1 - v.y) / 2 * r.height]);
      }
      camada.ecra = visiveis;
      g.lineWidth = 1.5;
      for (const [p, x, y] of visiveis) {
        const destaque = p === camada.sobre || (camada.arrasto && camada.arrasto.p === p);
        if (destaque && protegido(p)) {   // importado: anel cinzento, não se mexe
          g.beginPath(); g.arc(x, y, vis.tam + 4, 0, Math.PI * 2); g.strokeStyle = "#8b949c"; g.stroke();
        }
        g.beginPath(); g.arc(x, y, destaque ? vis.tam + 2 : p.sel ? vis.tam + 1 : vis.tam, 0, Math.PI * 2);
        g.fillStyle = destaque ? "#ffffff" : p.sel ? "#7fd3ff" : corDoPonto(p); g.fill();
        g.strokeStyle = "#1c2126"; g.stroke();
      }
      // rótulos: com muitos pontos à vista ficariam uma mancha; aproximar mostra-os
      if (mostrarRotulos && visiveis.length <= 600) {
        g.font = "12px Segoe UI, Arial, sans-serif"; g.textBaseline = "middle"; g.lineJoin = "round";
        for (const [p, x, y] of visiveis) {
          const t = [vis.num ? p.num : "", vis.desc ? p.desc : "", vis.cota ? p.z.toFixed(2) : ""].filter((x) => x !== "").join(" ");
          if (!t) continue;
          g.lineWidth = 3; g.strokeStyle = "rgba(18,22,26,.9)"; g.strokeText(t, x + vis.tam + 4, y);
          g.fillStyle = "#e6e8ea"; g.fillText(t, x + vis.tam + 4, y);
        }
      } else if (mostrarRotulos && visiveis.length) {
        g.font = "12px Segoe UI, Arial, sans-serif"; g.fillStyle = "#aab2ba"; g.textAlign = "left"; g.textBaseline = "bottom";
        g.fillText(IDIOMA.t("{n} pontos à vista: aproxime para ver os rótulos", { n: visiveis.length }), 12, r.height - 10);
      }
    })();

    // Arrastar um ponto para o reposicionar na nuvem (fase de captura: chega antes do Potree)
    const perto = (e) => {
      const r = alvo.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
      let melhor = null, dm = 9;
      for (const [p, x, y] of camada.ecra || []) { const d = Math.hypot(x - mx, y - my); if (d < dm) { dm = d; melhor = p; } }
      return melhor;
    };
    // Mover um ponto: Alt + arrastar. Sem Alt, clicar ao lado de um ponto cria outro (pick fino).
    document.addEventListener("mousedown", (e) => {
      if (e.button !== 0 || e.target !== alvo || window.pickerPausado || !e.altKey) return;
      const p = perto(e);
      if (!p) return;
      e.stopPropagation(); e.preventDefault();
      if (protegido(p)) {
        aviso(IDIOMA.t("O ponto {num} foi importado ({p}): não se move no visualizador.", { num: p.num, p: nomeFonte(p) }));
        return;
      }
      camada.arrasto = { p, x: e.clientX, y: e.clientY, moveu: false, antes: { x: p.x, y: p.y, z: p.z } };
    }, true);
    const marcarSobre = (p, alt) => {
      if (p !== camada.sobre) { camada.sobre = p; camada.sujo = true; }
      alvo.style.cursor = p && alt ? (protegido(p) ? "not-allowed" : "move") : "";
    };
    window.addEventListener("keyup", (e) => { if (e.key === "Alt" && !camada.arrasto) marcarSobre(null, false); });
    window.addEventListener("mousemove", (e) => {
      const a = camada.arrasto;
      if (!a) {
        if (e.target === alvo && !window.pickerPausado) marcarSobre(e.altKey ? perto(e) : null, e.altKey);
        else if (camada.sobre) marcarSobre(null, false);
        return;
      }
      if (Math.hypot(e.clientX - a.x, e.clientY - a.y) > 3) a.moveu = true;
      if (!a.moveu) return;
      const r = alvo.getBoundingClientRect();
      const nuvens = viewer.scene.pointclouds.filter((pc) => pc.visible && !pc.ignorarPick);
      const hit = Potree.Utils.getMousePointCloudIntersection(
        { x: e.clientX - r.left, y: e.clientY - r.top }, viewer.scene.getActiveCamera(), viewer, nuvens, { pickClipped: true });
      if (hit) { a.p.x = hit.location.x; a.p.y = hit.location.y; a.p.z = hit.location.z; camada.sujo = true; }
      e.stopPropagation();
    }, true);
    window.addEventListener("mouseup", (e) => {
      const a = camada.arrasto;
      if (!a) return;
      camada.arrasto = null; camada.sujo = true;
      e.stopPropagation();
      if (a.cancelado) return;
      let nota = "";
      if (a.moveu) {
        const c = calcularCota(a.p.x, a.p.y, a.p.z, regraAtiva(a.p.desc, e.shiftKey));
        a.p.z = c.z;
        if (c.modo !== "exato" || c.nota) nota = " · " + textoCota(c);
      }
      if (a.moveu) {
        const p = a.p, de = a.antes, para = { x: p.x, y: p.y, z: p.z };
        const dz = para.z - de.z;
        registar({
          nome: `mover ${p.num}`,
          desfazer() { Object.assign(p, de); camada.sujo = true; },
          refazer() { Object.assign(p, para); camada.sujo = true; },
        });
        salvar(); atualizarTela();
        const vg = (v, d) => IDIOMA.num(v, d);
        aviso(IDIOMA.t("Ponto {num} movido {d} m (ΔZ {dz}){nota}. Ctrl+Z desfaz.", { num: p.num, d: vg(Math.hypot(para.x - de.x, para.y - de.y), 2), dz: (dz >= 0 ? "+" : "−") + vg(Math.abs(dz), 3), nota }), nota ? 6000 : 3000);
      } else aviso(IDIOMA.t("Ponto {num} ({desc}). Alt + arrastar muda-o de sítio.", { num: a.p.num, desc: a.p.desc }));
    }, true);
  }

  function cancelarArrasto() {
    const a = camada.arrasto;
    if (!a) return false;
    Object.assign(a.p, a.antes);
    a.cancelado = true; a.moveu = false;
    camada.sujo = true;
    aviso(IDIOMA.t("Mover o ponto {num} cancelado.", { num: a.p.num }));
    return true;
  }

  // Apaga só os pontos pickados; os importados ficam (apagam-se na página do projeto, por importação)
  function limparTodos() {
    const pickados = pontos.filter((p) => !protegido(p));
    if (!pickados.length) { aviso(IDIOMA.t("Não há pontos pickados para apagar.")); return; }
    const ficam = pontos.length - pickados.length;
    const itens = tirarPontos(pickados);
    const numAntes = proximoNumero;
    // a numeração continua depois dos números que ainda existem (base e arquivo), para não os repetir
    const usados = [...pontos, ...arquivo.flatMap((l) => l.pontos)].map((p) => p.num).filter((n) => n >= NUMERO_INICIAL);
    proximoNumero = usados.length ? Math.max(...usados) + 1 : NUMERO_INICIAL;
    const numDepois = proximoNumero;
    registar({
      nome: IDIOMA.t("apagar {n} pontos pickados", { n: itens.length }),
      desfazer() { reporItens(itens); proximoNumero = numAntes; },
      refazer() { tirarPontos(itens.map((x) => x.p)); proximoNumero = numDepois; },
    });
    salvar();
    atualizarTela();
    apagado((itens.length === 1 ? IDIOMA.t("1 ponto pickado apagado.") : IDIOMA.t("{n} pontos pickados apagados.", { n: itens.length })) + (ficam ? " " + IDIOMA.t("Os {n} pontos importados ficam.", { n: ficam }) : ""));
  }

  // ---------- Teclado ----------
  function aoTeclar(e) {
    if (e.key === "Escape" && cancelarArrasto()) { e.preventDefault(); return; }
    if (e.key === "Alt") e.preventDefault();   // Alt sozinho não deve ir para menus da janela
    const alvo = e.target;
    if (alvo && (alvo.tagName === "INPUT" || alvo.tagName === "TEXTAREA" || alvo.tagName === "SELECT")) {
      if (e.key === "Enter" || e.key === "Escape") alvo.blur();
      return;   // dentro de um campo, Ctrl+Z é o do próprio campo
    }
    const k = e.key.toLowerCase();
    if (e.ctrlKey && (k === "y" || (k === "z" && e.shiftKey))) {
      e.preventDefault();
      refazer();
      return;
    }
    if (e.ctrlKey && k === "z") {
      e.preventDefault();
      desfazer();
      return;
    }
    if (e.key.toLowerCase() === "p" && !e.ctrlKey) {
      alternarPick();
      return;
    }
    const c = CODIGOS.find((c) => c.tecla === e.key);
    if (c) selecionarCodigo(c.codigo);
  }

  function selecionarCodigo(codigo) {
    el("pk-desc").value = codigo;
    atualizarTela();
  }

  function alternarPick() {
    modoPick = !modoPick;
    atualizarTela();
  }

  // ---------- Exportação ----------
  function exportar() {
    if (!pontos.length) {
      aviso(IDIOMA.t("Ainda não há pontos para exportar."));
      return;
    }
    exportarLista(pontos, "");
    pontos.forEach((p) => (p.exportado = true));
    salvar(); atualizarTela();
    aviso(IDIOMA.t("{n} pontos exportados em {formato}.", { n: pontos.length, formato }));
  }

  function exportarLista(lista, sufixo) {
    // N = Y (norte), E = X (este)
    const d = CASAS_DECIMAIS;
    const linhas = [...lista]
      .sort((a, b) => a.num - b.num)
      .map((p) => {
        const n = p.y.toFixed(d), e = p.x.toFixed(d);
        const ne = formato === "PNEZD" ? [n, e] : [e, n];
        return [p.num, ...ne, p.z.toFixed(d), p.desc.replace(/,/g, " ")].join(",");
      });
    const blob = new Blob([linhas.join("\r\n") + "\r\n"], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = NOME_NUVEM + (sufixo ? "_" + sufixo : "") + "_" + formato + "_" + carimboData() + ".csv";
    a.click();
    URL.revokeObjectURL(a.href);
  }

  // ---------- Origem dos pontos (por nuvem) ----------
  function adivinharOrigem(nuvem) {
    if (/rpas|drone|uav|dji|foto/i.test(nuvem)) return ORIGENS.find((o) => /drone/i.test(o)) || "";
    if (/slam|mls|leitura/i.test(nuvem)) return ORIGENS.find((o) => /slam/i.test(o)) || "";
    return "";
  }
  function origemDaNuvem(nuvem) {
    if (!nuvem) return "";
    if (!(nuvem in origensNuvem)) origensNuvem[nuvem] = adivinharOrigem(nuvem);
    return origensNuvem[nuvem];
  }
  function nuvensPickaveis() {
    return viewer.scene.pointclouds.filter((pc) => !pc.ignorarPick && pc.name).map((pc) => pc.name);
  }
  let assinaturaOrigens = "";
  function renderOrigens() {
    const nuvens = [...new Set([...nuvensPickaveis(), ...pontos.map((p) => p.nuvem).filter(Boolean)])];
    const ass = nuvens.join("|") + "#" + nuvens.map((n) => origensNuvem[n] || "").join("|");
    if (ass === assinaturaOrigens) return;
    assinaturaOrigens = ass;
    const caixa = el("pk-origens");
    caixa.innerHTML = "";
    caixa.hidden = !nuvens.length;
    for (const n of nuvens) {
      const atual = origemDaNuvem(n);
      const linha = document.createElement("div");
      linha.className = "pk-origem";
      const nome = document.createElement("span");
      nome.textContent = n.replace(/\.copc\.laz$/i, "");
      nome.title = n;
      const sel = document.createElement("select");
      sel.setAttribute("aria-label", IDIOMA.t("Origem dos pontos de {nome}", { nome: nome.textContent }));
      sel.innerHTML = `<option value="">${IDIOMA.t("Sem origem")}</option>` +
        [...new Set([...ORIGENS, atual].filter(Boolean))].map((o) => `<option ${o === atual ? "selected" : ""}>${escapar(o)}</option>`).join("");
      sel.addEventListener("change", () => mudarOrigemNuvem(n, sel.value));
      linha.append(nome, sel);
      caixa.appendChild(linha);
    }
  }
  function mudarOrigemNuvem(nuvem, nova) {
    const antiga = origensNuvem[nuvem] || "";
    origensNuvem[nuvem] = nova;
    // os pontos desta nuvem que ainda tinham a origem antiga acompanham a mudança
    const mudados = [];
    const aplicar = (p) => { if (p.nuvem === nuvem && !protegido(p) && (p.origem || "") === antiga) { p.origem = nova; mudados.push(p); } };
    pontos.forEach(aplicar);
    arquivo.forEach((l) => l.pontos.forEach(aplicar));
    const n = mudados.length;
    registar({
      nome: IDIOMA.t("origem de {nuvem}", { nuvem: nuvem.replace(/\.copc\.laz$/i, "") }),
      desfazer() { origensNuvem[nuvem] = antiga; mudados.forEach((p) => (p.origem = antiga)); assinaturaOrigens = ""; },
      refazer() { origensNuvem[nuvem] = nova; mudados.forEach((p) => (p.origem = nova)); assinaturaOrigens = ""; },
    });
    salvar(); atualizarTela();
    aviso(IDIOMA.t("Origem de {nuvem}: {origem}.", { nuvem: nuvem.replace(/\.copc\.laz$/i, ""), origem: nova || IDIOMA.t("nenhuma") }) +
      (n ? " " + (n === 1 ? IDIOMA.t("1 ponto atualizado.") : IDIOMA.t("{n} pontos atualizados.", { n })) : ""));
  }

  // aviso com o botão Desfazer, logo a seguir a apagar (que já registou a ação)
  function apagado(texto) { const a = historico.desfazer[historico.desfazer.length - 1]; window.APAGADO(texto, desfazer, () => historico.desfazer[historico.desfazer.length - 1] === a); }

  // ---------- Seleção ----------
  const selecionados = () => pontos.filter((p) => p.sel);
  async function selecionar(como) {
    if (como === "todos") pontos.forEach((p) => (p.sel = true));
    else if (como === "nenhum") pontos.forEach((p) => (p.sel = false));
    else if (como === "novos") pontos.forEach((p) => (p.sel = !p.exportado));
    else if (como === "codigo") {
      const c = (await window.PEDIR.um(IDIOMA.t("Selecionar os pontos com que código? (ex.: TN, MU, CX)"), el("pk-desc").value.trim().split(" ")[0], { sugestoes: [...new Set(pontos.map((p) => p.desc.trim().split(/\s+/)[0].toUpperCase()).filter(Boolean))].sort() }) || "").trim().toUpperCase();
      if (!c) return;
      pontos.forEach((p) => (p.sel = (p.desc.trim().split(/\s+/)[0] || "").toUpperCase() === c));
    } else if (como === "grupo") {
      selecionarPorGrupo();
      return;
    } else if (como === "origem") {
      const SEM = IDIOMA.t("(sem origem)");
      const existentes = [...new Set(pontos.map((p) => p.origem || SEM))];
      const o = existentes.length ? await window.PEDIR.um(IDIOMA.t("Selecionar os pontos com que origem?"), existentes[0], { tipo: "lista", opcoes: existentes.map((x) => [x, x]) }) : null;
      if (o === null) return;
      const alvo = o.trim().toLowerCase() === SEM.toLowerCase() ? "" : o.trim().toLowerCase();
      pontos.forEach((p) => (p.sel = (p.origem || "").toLowerCase() === alvo));
    } else if (como === "intervalo") {
      const nums = pontos.map((p) => p.num).filter(Number.isFinite);
      const r = await window.PEDIR(IDIOMA.t("Selecionar pontos pelo número"), [{ id: "de", rot: IDIOMA.t("Do número"), tipo: "numero", obrigatorio: true, valor: nums.length ? nums.reduce((a, b) => Math.min(a, b)) : "" },
        { id: "ate", rot: IDIOMA.t("Ao número"), tipo: "numero", obrigatorio: true, valor: nums.length ? nums.reduce((a, b) => Math.max(a, b)) : "" }]);
      if (!r) return;
      const a = Number(r.de), b = Number(r.ate);
      pontos.forEach((p) => (p.sel = p.num >= Math.min(a, b) && p.num <= Math.max(a, b)));
    }
    camada.sujo = true;
    atualizarTela();
  }
  // ---------- Grupos: mostrar só alguns, cada um com a sua cor ----------
  // Desmarcar um grupo (grupos.fora) esconde os pontos dele, mesmo os que também estão noutro grupo.
  // "Ver só este" (grupos.ativos) mostra só os desses grupos e, enquanto durar, manda sobre os escondidos.
  // Pontos acabados de pickar, que o servidor ainda não avaliou, ficam sempre visíveis.
  // null = escondido pelo filtro de grupos. A cor segue a escolha do separador Pontos:
  // por grupo (o primeiro grupo do ponto, pela prioridade), por origem, por código ou única.
  const mostraGrupo = (id) => (grupos.ativos.size ? grupos.ativos.has(id) : !grupos.fora.has(id));
  function mudarGrupo(id, on) {
    if (grupos.ativos.size) {
      on ? grupos.ativos.add(id) : grupos.ativos.delete(id);
      if (!grupos.ativos.size) grupos.fora.add(id);   // desmarcar o último do "ver só" não pode voltar a mostrá-lo
    } else on ? grupos.fora.delete(id) : grupos.fora.add(id);
    guardarFiltro();
  }
  function guardarFiltro() {
    try {
      localStorage.setItem("picker_grupos_" + PROJETO, JSON.stringify([...grupos.ativos]));
      localStorage.setItem("picker_grupos_fora_" + PROJETO, JSON.stringify([...grupos.fora]));
    } catch (e) {}
    camada.sujo = true;
    renderGrupos();
    window.dispatchEvent(new Event("picker:mudou"));   // o perfil e o corte horizontal também mostram os pontos
  }
  function corDoPonto(p) {
    const n = String(p.num);
    let doGrupo = null;
    if (grupos.ativos.size) {
      for (const g of grupos.lista) if (grupos.ativos.has(g.id) && g.membros.has(n)) { doGrupo = g; break; }
      if (!doGrupo && grupos.conhecidos.has(n)) return null;
    } else if (grupos.fora.size && grupos.lista.some((g) => grupos.fora.has(g.id) && g.membros.has(n))) {
      return null;
    } else if (vis.corPor === "grupo") {
      for (const g of grupos.lista) if (g.membros.has(n)) { doGrupo = g; break; }
    }
    if (vis.corPor === "grupo") return doGrupo?.cor || "#f2c200";
    if (vis.corPor === "origem") return corChave("o:" + (p.origem || ""));
    if (vis.corPor === "codigo") return corChave("c:" + String(p.desc || "").trim().split(/\s+/)[0].toUpperCase());
    return "#f2c200";
  }
  async function carregarGrupos() {
    if (!PROJETO) return;
    try {
      const r = await fetch("/api/projetos/" + encodeURIComponent(PROJETO) + "/grupos/membros");
      if (!r.ok) return;
      grupos.lista = ((await r.json()).grupos || []).map((g) => ({ ...g, membros: new Set(g.numeros) }));
      grupos.conhecidos = new Set(pontos.map((p) => String(p.num)));
      for (const id of [...grupos.ativos]) if (!grupos.lista.some((g) => g.id === id)) grupos.ativos.delete(id);
      for (const id of [...grupos.fora]) if (!grupos.lista.some((g) => g.id === id)) grupos.fora.delete(id);
    } catch (e) { return; }
    renderGrupos();
    camada.sujo = true;
    window.dispatchEvent(new Event("picker:mudou"));
  }
  function renderGrupos() {
    const caixa = el("pk-grupos-caixa");
    if (!caixa) return;
    caixa.hidden = !grupos.lista.length;
    el("pk-grupos").innerHTML = "";
    for (const g of grupos.lista) {
      const linha = document.createElement("label");
      linha.className = "pk-grupo";
      linha.innerHTML = `<input type="checkbox"><span class="pk-bola"></span><span class="pk-gnome"></span><small></small>`;
      const cb = linha.querySelector("input");
      cb.checked = mostraGrupo(g.id);
      linha.querySelector(".pk-bola").style.background = g.cor || "#f2c200";
      linha.querySelector(".pk-gnome").textContent = g.nome;
      linha.querySelector("small").textContent = g.numeros.length;
      cb.addEventListener("change", () => {
        mudarGrupo(g.id, cb.checked);
        const vis = pontos.filter((p) => corDoPonto(p) !== null).length;
        aviso(vis < pontos.length ? IDIOMA.t("A mostrar {vis} de {n} pontos.", { vis, n: pontos.length }) : IDIOMA.t("A mostrar todos os pontos."));
      });
      el("pk-grupos").appendChild(linha);
    }
  }

  // Grupos de pontos do projeto: o servidor diz que números estão em cada grupo
  async function selecionarPorGrupo() {
    let lista = [];
    try {
      const r = await fetch("/api/projetos/" + encodeURIComponent(PROJETO) + "/grupos/membros");
      lista = (await r.json()).grupos || [];
    } catch (e) { aviso(IDIOMA.t("Não foi possível ler os grupos do projeto.")); return; }
    if (!lista.length) { aviso(IDIOMA.t("Este projeto ainda não tem grupos. Crie-os na página do projeto.")); return; }
    const resp = await window.PEDIR.um(IDIOMA.t("Selecionar os pontos de que grupo?"), "0", { tipo: "lista", opcoes: lista.map((g, i) => [String(i), `${g.nome} (${g.numeros.length})`]) });
    if (resp === null) return;
    const g = lista[+resp];
    const nums = new Set(g.numeros);
    pontos.forEach((p) => (p.sel = nums.has(String(p.num))));
    camada.sujo = true;
    atualizarTela();
    const n = selecionados().length;
    aviso(IDIOMA.t("{n} pontos do grupo “{nome}” selecionados.", { n, nome: g.nome }) + (n < g.numeros.length ? " " + IDIOMA.t("(Os restantes estão no arquivo ou ainda não foram guardados.)") : ""));
  }

  function exportarSelecionados() {
    const s = selecionados();
    if (!s.length) return;
    exportarLista(s, "selecao");
    s.forEach((p) => (p.exportado = true));
    salvar(); atualizarTela();
    aviso(IDIOMA.t("{n} pontos selecionados exportados em {formato}.", { n: s.length, formato }));
  }
  function apagarSelecionados() {
    const todos = selecionados(), s = todos.filter((p) => !protegido(p)), ficam = todos.length - s.length;
    if (!s.length) { if (ficam) aviso(IDIOMA.t("Os {ficam} selecionados são importados: apagam-se na página do projeto.", { ficam })); return; }
    const itens = tirarPontos(s);
    registar({
      nome: `apagar ${itens.length} ${itens.length === 1 ? "ponto" : "pontos"}`,
      desfazer() { reporItens(itens); },
      refazer() { tirarPontos(itens.map((x) => x.p)); },
    });
    salvar(); atualizarTela();
    apagado((itens.length === 1 ? IDIOMA.t("1 ponto apagado.") : IDIOMA.t("{n} pontos apagados.", { n: itens.length })) + (ficam ? " " + IDIOMA.t("{n} importados ficaram.", { n: ficam }) : ""));
  }

  // ---------- Arquivo: pontos guardados à parte, que se podem repor ----------
  function limpo(p) {
    const { num, x, y, z, desc, nuvem, origem, fonte, exportado } = p;
    // fonte: "" para pickados; "csv:<ficheiro>" para pontos importados na página do projeto
    return { num, x, y, z, desc, nuvem: nuvem || "", origem: origem || "", fonte: fonte || "", exportado: !!exportado };
  }
  async function arquivarSelecionados() {
    const todos = selecionados(), s = todos.filter((p) => !protegido(p)), ficam = todos.length - s.length;
    if (!s.length) { if (ficam) aviso(IDIOMA.t("Os {ficam} selecionados são importados: não se arquivam no visualizador.", { ficam })); return; }
    const agora = new Date();
    const padrao = IDIOMA.t("Lote de {data}", { data: agora.toLocaleDateString(IDIOMA.locale) + " " + agora.toLocaleTimeString(IDIOMA.locale, { hour: "2-digit", minute: "2-digit" }) });
    const nome = await window.PEDIR.um(IDIOMA.t("Arquivar {n} pontos pickados.", { n: s.length }) + (ficam ? " " + IDIOMA.t("({n} importados ficam.)", { n: ficam }) : "") + " " + IDIOMA.t("Nome do lote:"), padrao);
    if (nome === null) return;
    const lote = { id: "l" + Date.now().toString(36), nome: nome.trim() || padrao, criado_em: agora.toISOString().slice(0, 19), pontos: s.map(limpo) };
    arquivo.push(lote);
    const itens = tirarPontos(s);
    registar({
      nome: IDIOMA.t("arquivar {n} pontos", { n: itens.length }),
      desfazer() { arquivo = arquivo.filter((l) => l !== lote); reporItens(itens); },
      refazer() { arquivo.push(lote); tirarPontos(itens.map((x) => x.p)); },
    });
    salvar(); atualizarTela();
    aviso(IDIOMA.t("{n} pontos arquivados em \"{nome}\". Saem da nuvem e da exportação; pode repô-los no Arquivo.", { n: s.length, nome: lote.nome }));
  }
  function reporLote(id) {
    const lote = arquivo.find((l) => l.id === id); if (!lote) return;
    const usados = new Set(pontos.map((p) => p.num));
    const numAntes = proximoNumero, posLote = arquivo.indexOf(lote), novos = [];
    let renumerados = 0;
    for (const p of lote.pontos) {
      const q = { ...p, sel: false };
      if (usados.has(q.num)) {   // número entretanto reutilizado: fica com o próximo livre
        while (usados.has(proximoNumero)) proximoNumero++;
        q.num = proximoNumero++; renumerados++;
      }
      usados.add(q.num);
      adicionarPonto(q);
      novos.push(q);
    }
    arquivo = arquivo.filter((l) => l !== lote);
    const numDepois = proximoNumero;
    registar({
      nome: `repor o lote "${lote.nome}"`,
      desfazer() { tirarPontos(novos); arquivo.splice(posLote, 0, lote); proximoNumero = numAntes; },
      refazer() { novos.forEach(adicionarPonto); arquivo = arquivo.filter((l) => l !== lote); proximoNumero = numDepois; },
    });
    salvar(); atualizarTela();
    aviso(IDIOMA.t("{n} pontos repostos de \"{nome}\".", { n: lote.pontos.length, nome: lote.nome }) + (renumerados ? " " + IDIOMA.t("{n} tiveram de mudar de número.", { n: renumerados }) : ""));
  }
  function exportarLote(id) {
    const lote = arquivo.find((l) => l.id === id); if (!lote) return;
    exportarLista(lote.pontos, lote.nome.replace(/[^\w\-]+/g, "_").slice(0, 40));
    aviso(IDIOMA.t("{n} pontos de \"{nome}\" exportados em {formato}.", { n: lote.pontos.length, nome: lote.nome, formato }));
  }
  function apagarLote(id) {
    const lote = arquivo.find((l) => l.id === id); if (!lote) return;
    const pos = arquivo.indexOf(lote);
    arquivo = arquivo.filter((l) => l !== lote);
    registar({
      nome: `apagar o lote "${lote.nome}"`,
      desfazer() { arquivo.splice(pos, 0, lote); },
      refazer() { arquivo = arquivo.filter((l) => l !== lote); },
    });
    salvar(); atualizarTela();
    apagado(IDIOMA.t("Lote “{nome}” apagado ({n} pontos).", { nome: lote.nome, n: lote.pontos.length }));
  }
  function renderArquivo() {
    const caixa = el("pk-arquivo"), n = arquivo.reduce((s, l) => s + l.pontos.length, 0);
    caixa.hidden = !arquivo.length;
    el("pk-arquivo-titulo").textContent = `Arquivo: ${arquivo.length} ${arquivo.length === 1 ? "lote" : "lotes"}, ${n} pontos`;
    const lista = el("pk-arquivo-lista");
    lista.innerHTML = "";
    for (const l of [...arquivo].reverse()) {
      const nums = l.pontos.map((p) => p.num);
      const linha = document.createElement("div");
      linha.className = "pk-lote";
      linha.innerHTML = `<div><strong></strong><small></small></div>
        <button data-a="repor" title="${IDIOMA.t("Voltar a pôr estes pontos na nuvem")}">${IDIOMA.t("Repor")}</button>
        <button data-a="csv" title="${IDIOMA.t("Exportar só este lote")}">${IDIOMA.t("CSV")}</button>
        <button data-a="apagar" class="pk-del" title="${IDIOMA.t("Apagar o lote de vez")}">✕</button>`;
      linha.querySelector("strong").textContent = l.nome;
      linha.querySelector("small").textContent = `${l.pontos.length} pontos (${Math.min(...nums)}–${Math.max(...nums)})`;
      linha.querySelector('[data-a="repor"]').addEventListener("click", () => reporLote(l.id));
      linha.querySelector('[data-a="csv"]').addEventListener("click", () => exportarLote(l.id));
      linha.querySelector('[data-a="apagar"]').addEventListener("click", () => apagarLote(l.id));
      lista.appendChild(linha);
    }
  }

  // ---------- Guardar e restaurar ----------
  function dadosParaGuardar() {
    return {
      proximoNumero,
      pontos: pontos.map(limpo),
      arquivo,
      origens: origensNuvem,
    };
  }

  function salvar() {
    window.ESTADO_GUARDAR?.("por");
    const dados = dadosParaGuardar();
    try {
      localStorage.setItem(CHAVE, JSON.stringify(dados));
    } catch (e) {
      console.warn("Picker: não foi possível guardar os pontos no navegador.", e);
    }
    camada.sujo = true;
    const url = enderecoServidor();
    if (!url) return;
    clearTimeout(temporizadorServidor);
    temporizadorServidor = setTimeout(async () => {
      try {
        const r = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(dadosParaGuardar()),
        });
        if (!r.ok) throw new Error(r.status);
        window.ESTADO_GUARDAR?.("feito");
        if (grupos.lista.length) carregarGrupos();   // os pontos novos podem ter entrado em grupos
      } catch (e) {
        window.ESTADO_GUARDAR?.("erro");
        aviso(IDIOMA.t("Não foi possível guardar os pontos no projeto. Exporte o CSV por segurança."));
      }
    }, 600);
  }

  function enderecoServidor() {
    if (PROJETO) return "/api/projetos/" + encodeURIComponent(PROJETO) + "/pontos";
    const nuvem = PARAMS.get("nuvem");
    return nuvem && /\.copc\.laz$/i.test(nuvem) ? "/api/pontos?nuvem=" + encodeURIComponent(nuvem) : null;
  }

  async function restaurar() {
    let dados = null, local = null;
    const url = enderecoServidor();
    if (url) {
      try {
        const r = await fetch(url);
        if (r.ok) dados = await r.json();
      } catch (e) {
        console.warn("Picker: não foi possível ler os pontos do servidor.", e);
      }
    }
    try { local = JSON.parse(localStorage.getItem(CHAVE)); } catch (e) { local = null; }
    const n = (d) => (d && Array.isArray(d.pontos) ? d.pontos.length : -1);
    let passarParaServidor = false;
    // O servidor manda (a página do projeto pode ter importado ou removido pontos).
    // A cópia do navegador só entra se o servidor não tiver nada (pontos de versões antigas).
    if (n(dados) < 0 && n(local) > 0) {
      dados = local;
      passarParaServidor = !!url;
    }
    if (dados && Array.isArray(dados.pontos)) {
      origensNuvem = dados.origens && typeof dados.origens === "object" ? { ...dados.origens } : {};
      let convertidos = 0;
      const converter = (p) => {
        // Até agora o campo "origem" guardava o nome da nuvem. Passa para "nuvem", e a origem
        // fica com o tipo associado a essa nuvem.
        if (!("nuvem" in p)) { p.nuvem = p.origem || ""; p.origem = origemDaNuvem(p.nuvem); convertidos++; }
        p.x = +p.x; p.y = +p.y; p.z = +p.z;
        return p;
      };
      dados.pontos.forEach((p) => adicionarPonto(converter(p)));
      (Array.isArray(dados.arquivo) ? dados.arquivo : []).forEach((l) => (l.pontos || []).forEach(converter));
      if (convertidos) passarParaServidor = !!url;
      proximoNumero = dados.proximoNumero || NUMERO_INICIAL;
      arquivo = Array.isArray(dados.arquivo) ? dados.arquivo : [];
    }
    atualizarTela();
    if (passarParaServidor) salvar();
  }

  // ---------- Interface ----------
  function criarPainel() {
    const css = `
      #pk-painel {
        position: fixed; top: 10px; right: 10px; z-index: 10000;
        width: 290px; max-height: calc(100vh - 20px); overflow-y: auto;
        background: rgba(28, 33, 38, 0.94); color: #e6e8ea;
        border: 1px solid #3a434b; border-radius: 6px; padding: 12px;
        font: 13px/1.4 "Segoe UI", Roboto, Arial, sans-serif;
        box-sizing: border-box;
      }
      #pk-painel * { box-sizing: border-box; }
      #pk-painel .pk-cabecalho { display: flex; justify-content: space-between;
        align-items: center; margin-bottom: 10px; }
      #pk-painel h2 { font-size: 15px; font-weight: 600; margin: 0; }
      #pk-modo { border: none; border-radius: 4px; padding: 4px 10px;
        font-weight: 600; cursor: pointer; }
      #pk-modo.ligado { background: #f2c200; color: #1c2126; }
      #pk-modo.desligado { background: #3a434b; color: #aab2ba; }
      #pk-painel label { display: block; color: #aab2ba; margin: 8px 0 4px; }
      #pk-painel input[type=text], #pk-painel input[type=number], #pk-painel select {
        width: 100%; padding: 6px 8px; background: #12161a; color: #fff;
        border: 1px solid #3a434b; border-radius: 4px; font-size: 14px; }
      #pk-painel input:focus-visible, #pk-painel button:focus-visible {
        outline: 2px solid #f2c200; outline-offset: 1px; }
      #pk-desc { font-size: 16px !important; font-weight: 600; }
      #pk-grupos { display: flex; flex-direction: column; gap: 2px; max-height: 160px; overflow-y: auto; }
      #pk-painel .pk-grupo { display: grid; grid-template-columns: 16px 12px 1fr auto; gap: 6px; align-items: center;
        margin: 0; color: #e6e8ea; cursor: pointer; padding: 2px 0; }
      #pk-painel .pk-grupo small { color: #8b949c; }
      #pk-painel .pk-bola { width: 11px; height: 11px; border-radius: 50%; border: 1px solid #0008; }
      #pk-grupos-caixa > label { display: flex; align-items: center; gap: 6px; }
      #pk-painel .pk-mini { margin-left: auto; padding: 0 8px; font-size: 12px; background: #242a30; color: #aab2ba;
        border: 1px solid #3a434b; border-radius: 3px; cursor: pointer; }
      #pk-origens { display: flex; flex-direction: column; gap: 4px; }
      #pk-painel .pk-origem { display: grid; grid-template-columns: 1fr 120px; gap: 6px; align-items: center; }
      #pk-painel .pk-origem span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #e6e8ea; }
      #pk-painel .pk-origem select { padding: 3px 6px; font-size: 13px; }
      #pk-painel label small { color: #6f7880; }
      #pk-codigos { display: grid; grid-template-columns: repeat(4, 1fr);
        gap: 4px; margin-top: 6px; }
      #pk-codigos button { background: #2a3138; color: #e6e8ea;
        border: 1px solid #3a434b; border-radius: 4px; padding: 5px 2px;
        cursor: pointer; font-size: 12px; }
      #pk-codigos button small { color: #8b949c; margin-right: 3px; }
      #pk-codigos button.ativo { border-color: #f2c200; color: #f2c200; }
      #pk-painel .pk-check { display: flex; align-items: center; gap: 6px;
        color: #e6e8ea; }
      #pk-painel .pk-acoes { display: grid; grid-template-columns: 1fr 1fr;
        gap: 6px; margin-top: 10px; }
      #pk-painel .pk-acoes button, #pk-limpar { padding: 7px; border-radius: 4px;
        border: 1px solid #3a434b; background: #2a3138; color: #e6e8ea; cursor: pointer; }
      #pk-painel .pk-acoes button:disabled { opacity: .45; cursor: default; }
      #pk-lista .pk-item.pk-imp > span:nth-child(2) { color: #7fa9c4; }
      #pk-lista .pk-item input[readonly] { color: #aab2ba; background: transparent; border-color: transparent; }
      #pk-lista .pk-del:disabled { visibility: hidden; }
      #pk-exportar { background: #f2c200 !important; color: #1c2126 !important;
        border-color: #f2c200 !important; font-weight: 600; }
      #pk-contagem { margin: 12px 0 4px; color: #aab2ba; }
      #pk-lista { max-height: 40vh; overflow-y: auto; border-top: 1px solid #3a434b; }
      #pk-painel [hidden] { display: none !important; }
      #pk-painel .pk-selecao { display: flex; gap: 8px; align-items: center; margin: 4px 0 6px; }
      #pk-painel .pk-selecao select { flex: 1; padding: 4px 6px; }
      #pk-nsel { color: #7fd3ff; font-size: 12px; white-space: nowrap; }
      #pk-painel .pk-acoes-sel { display: grid; grid-template-columns: 1.4fr 1fr 0.8fr; gap: 4px; margin-bottom: 6px; }
      #pk-painel #pk-busca { width: 100%; margin: 0 0 6px; }
      #pk-lista .pk-item .pk-ir { background: none; border: 0; color: #8b949c; cursor: pointer; padding: 0 2px; font-size: 13px; }
      #pk-lista .pk-item .pk-ir:hover { color: #f2c200; }
      #pk-painel .pk-acoes-sel button { padding: 5px 4px; border-radius: 4px; border: 1px solid #3a434b; background: #2a3138; color: #e6e8ea; cursor: pointer; font-size: 12px; }
      #pk-painel .pk-acoes-sel .pk-perigo { color: #ff8a8a; }
      #pk-lista .pk-item.pk-sel { background: rgba(127,211,255,.10); }
      #pk-lista .pk-item.pk-exp > span:nth-child(2) { color: #8b949c; }
      #pk-arquivo { margin-top: 10px; border-top: 1px solid #3a434b; padding-top: 6px; }
      #pk-arquivo-titulo { color: #aab2ba; margin-bottom: 4px; }
      #pk-arquivo .pk-lote { display: grid; grid-template-columns: 1fr auto auto 20px; gap: 4px; align-items: center; padding: 4px 0; border-bottom: 1px solid #2a3138; }
      #pk-arquivo .pk-lote strong { display: block; font-weight: 600; font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      #pk-arquivo .pk-lote small { color: #8b949c; font-size: 11px; }
      #pk-arquivo .pk-lote button { padding: 3px 6px; border-radius: 4px; border: 1px solid #3a434b; background: #2a3138; color: #e6e8ea; cursor: pointer; font-size: 11px; }
      #pk-arquivo .pk-lote .pk-del { border: none; background: none; color: #8b949c; }
      #pk-lista .pk-item { display: grid; grid-template-columns: 16px 52px 1fr 62px 18px 20px;
        gap: 4px; align-items: center; padding: 3px 0;
        border-bottom: 1px solid #2a3138; }
      #pk-lista .pk-item input { padding: 3px 5px; font-size: 12px; }
      #pk-lista .pk-z { text-align: right; color: #aab2ba; font-variant-numeric: tabular-nums; }
      #pk-lista .pk-del { background: none; border: none; color: #8b949c;
        cursor: pointer; font-size: 14px; }
      #pk-lista .pk-del:hover { color: #ff6b6b; }
      #pk-limpar { width: 100%; margin-top: 10px; color: #ff8a8a; }
      #pk-painel .pk-voltar { display: inline-block; color: #aab2ba; font-size: 12px;
        margin-bottom: 8px; text-decoration: none; }
      #pk-painel .pk-voltar:hover { color: #f2c200; }
      #pk-painel .pk-sup { margin-left: 14px; color: #f2c200; }
      /* Os rótulos dos pontos deixam passar os cliques, para se poder arrastar o marcador por baixo */
      .annotation, .annotation * { pointer-events: none !important; }
      #pk-aviso { min-height: 18px; margin-top: 8px; color: #f2c200; }
      #pk-cota-info { margin-top: 4px; color: #8b949c; font-size: 12px; }
      #pk-cota-info strong { color: #e6e8ea; font-weight: 600; }
      #pk-cota.forcada { border-color: #f2c200; color: #f2c200; }
      #pk-ajuda { margin-top: 6px; color: #8b949c; font-size: 12px; }
    `;
    const style = document.createElement("style");
    style.textContent = css;
    document.head.appendChild(style);

    const div = document.createElement("div");
    div.id = "pk-painel";
    div.innerHTML = `
      <a class="pk-voltar" href="${PROJETO ? "/app/projeto.html?projeto=" + encodeURIComponent(PROJETO) : "/app/inicio.html"}">${PROJETO ? IDIOMA.t("Voltar ao projeto") : IDIOMA.t("Voltar ao início")}</a>
      <a class="pk-voltar pk-sup" href="/app/topo.html${PROJETO ? "?projeto=" + encodeURIComponent(PROJETO)
        : PARAMS.get("nuvem") ? "?nuvem=" + encodeURIComponent(PARAMS.get("nuvem")) : ""}"
        title="${IDIOMA.t("Criar ou editar a superfície e exportar a planta em DXF")}">${IDIOMA.t("Superfície e planta")}</a>
      <div class="pk-cabecalho">
        <h2>${IDIOMA.t("Pontos")}</h2>
        <button id="pk-modo" title="${IDIOMA.t("Ligar ou desligar o pick (tecla P)")}"></button>
      </div>
      <label for="pk-desc">${IDIOMA.t("Descrição do próximo ponto")}</label>
      <input id="pk-desc" type="text" placeholder="${IDIOMA.t("Código ou texto livre")}" autocomplete="off">
      <div id="pk-codigos"></div>
      <div id="pk-cota-caixa">
        <label for="pk-cota">${IDIOMA.t("Cota do ponto")}</label>
        <select id="pk-cota" title="${IDIOMA.t("Como se calcula a cota dos pontos pickados")}">
          <option value="">${IDIOMA.t("Pela regra do código")}</option>
          <option value="exato">${IDIOMA.t("Sempre exata (ponto clicado)")}</option>
          <option value="solo">${IDIOMA.t("Sempre a mediana do solo")}</option>
          <option value="baixo">${IDIOMA.t("Sempre a mais baixa")}</option>
          <option value="alto">${IDIOMA.t("Sempre a mais alta")}</option>
        </select>
        <div id="pk-cota-info"></div>
      </div>
      <div id="pk-grupos-caixa" hidden>
        <label>${IDIOMA.t("Grupos")} <small>${IDIOMA.t("(marque para filtrar)")}</small>
          <button id="pk-grupos-atualizar" class="pk-mini" title="${IDIOMA.t("Voltar a ler os grupos do projeto")}">${IDIOMA.t("Atualizar")}</button></label>
        <div id="pk-grupos"></div>
      </div>
      <div id="pk-origens-caixa">
        <label>${IDIOMA.t("Origem dos pontos")} <small>${IDIOMA.t("(campo à parte da descrição)")}</small></label>
        <div id="pk-origens" hidden></div>
      </div>
      <label for="pk-num">${IDIOMA.t("Próximo número")}</label>
      <input id="pk-num" type="number" min="1" step="1">
      <label for="pk-formato">${IDIOMA.t("Formato do CSV")}</label>
      <select id="pk-formato">
        <option value="PNEZD">${IDIOMA.t("PNEZD (norte, este)")}</option>
        <option value="PENZD">${IDIOMA.t("PENZD (este, norte)")}</option>
      </select>
      <label class="pk-check"><input id="pk-rot" type="checkbox" checked> ${IDIOMA.t("Mostrar rótulos na nuvem")}</label>
      <div class="pk-acoes">
        <button id="pk-desfazer" title="${IDIOMA.t("Ctrl+Z")}">${IDIOMA.t("Desfazer")}</button>
        <button id="pk-refazer" title="${IDIOMA.t("Ctrl+Y")}">${IDIOMA.t("Refazer")}</button>
      </div>
      <button id="pk-exportar">${IDIOMA.t("Exportar CSV")}</button>
      <div id="pk-contagem"></div>
      <div class="pk-selecao">
        <select id="pk-sel" title="${IDIOMA.t("Selecionar pontos")}">
          <option value="">${IDIOMA.t("Selecionar…")}</option><option value="todos">${IDIOMA.t("Todos")}</option><option value="novos">${IDIOMA.t("Ainda não exportados")}</option>
          <option value="codigo">${IDIOMA.t("Por código…")}</option><option value="origem">${IDIOMA.t("Por origem…")}</option>${PROJETO ? `<option value="grupo">${IDIOMA.t("Por grupo…")}</option>` : ""}<option value="intervalo">${IDIOMA.t("Por números…")}</option><option value="nenhum">${IDIOMA.t("Nenhum")}</option>
        </select>
        <span id="pk-nsel"></span>
      </div>
      <div class="pk-acoes-sel" id="pk-acoes-sel" hidden>
        <button id="pk-exp-sel">${IDIOMA.t("Exportar selecionados")}</button>
        <button id="pk-arq-sel" title="${IDIOMA.t("Tira-os da nuvem mas guarda-os à parte, para repor depois")}">${IDIOMA.t("Arquivar")}</button>
        <button id="pk-del-sel" class="pk-perigo">${IDIOMA.t("Apagar")}</button>
        <button id="pk-desc-sel" title="${IDIOMA.t("Mudar a descrição de todos os selecionados")}">${IDIOMA.t("Descrição…")}</button>
        <button id="pk-origem-sel" title="${IDIOMA.t("Mudar a origem de todos os selecionados")}">${IDIOMA.t("Origem…")}</button>
        <button id="pk-ver-sel" title="${IDIOMA.t("Enquadrar os selecionados")}">${IDIOMA.t("◎ Ver")}</button>
      </div>
      <input id="pk-busca" type="search" placeholder="${IDIOMA.t("Procurar (número, descrição ou origem)")}" autocomplete="off">
      <div id="pk-lista"></div>
      <div id="pk-arquivo" hidden>
        <div id="pk-arquivo-titulo"></div>
        <div id="pk-arquivo-lista"></div>
      </div>
      <button id="pk-limpar" title="${IDIOMA.t("Os pontos importados não são apagados")}">${IDIOMA.t("Apagar os pontos pickados")}</button>
      <div id="pk-aviso"></div>
      <div id="pk-ajuda">${IDIOMA.t("Clique na nuvem para criar um ponto. Arraste para navegar. Teclas {a} a {b} escolhem o código, P liga ou desliga o pick. Shift+clique usa a cota exata. Alt + arrastar move um ponto pickado (Esc cancela). Ctrl+Z desfaz, Ctrl+Y refaz.", { a: CODIGOS[0].tecla, b: CODIGOS[CODIGOS.length - 1].tecla })}</div>
    `;
    document.body.appendChild(div);

    const grade = el("pk-codigos");
    CODIGOS.forEach((c) => {
      const b = document.createElement("button");
      b.innerHTML = `<small>${c.tecla}</small>${escapar(c.codigo)}`;
      b.title = c.nome;
      b.dataset.codigo = c.codigo;
      b.addEventListener("click", () => selecionarCodigo(c.codigo));
      grade.appendChild(b);
    });

    el("pk-modo").addEventListener("click", alternarPick);
    el("pk-grupos-atualizar").addEventListener("click", (e) => { e.preventDefault(); carregarGrupos(); });
    el("pk-desc").addEventListener("input", atualizarBotoes);
    el("pk-cota").addEventListener("change", (e) => {
      cotaForcada = e.target.value;
      atualizarBotoes();
      aviso(cotaForcada ? IDIOMA.t("Todos os pontos com {modo}, até voltar a “Pela regra do código”.", { modo: NOMES_MODO[cotaForcada] }) : IDIOMA.t("A cota volta a seguir a regra de cada código."));
    });
    el("pk-num").addEventListener("change", (e) => {
      const n = parseInt(e.target.value, 10);
      if (n > 0) proximoNumero = n;
      if (pontos.some((p) => p.num === proximoNumero)) {
        aviso(IDIOMA.t("O número {n} já existe; o próximo livre será usado.", { n: proximoNumero }));
      }
      salvar();
    });
    el("pk-rot").addEventListener("change", (e) => {
      mostrarRotulos = e.target.checked;
      camada.sujo = true;
    });
    el("pk-formato").value = formato;
    el("pk-formato").addEventListener("change", (e) => {
      formato = e.target.value;
      try { localStorage.setItem("picker_formato", formato); } catch (err) {}
    });
    el("pk-desfazer").addEventListener("click", desfazer);
    el("pk-refazer").addEventListener("click", refazer);
    el("pk-exportar").addEventListener("click", exportar);
    el("pk-limpar").addEventListener("click", limparTodos);
    el("pk-sel").addEventListener("change", (e) => { const v = e.target.value; e.target.value = ""; if (v) selecionar(v); });
    el("pk-exp-sel").addEventListener("click", exportarSelecionados);
    el("pk-arq-sel").addEventListener("click", arquivarSelecionados);
    el("pk-del-sel").addEventListener("click", apagarSelecionados);
    el("pk-desc-sel").addEventListener("click", () => editarSelecionados("desc"));
    el("pk-origem-sel").addEventListener("click", () => editarSelecionados("origem"));
    el("pk-ver-sel").addEventListener("click", () => enquadrar(selecionados()));
    el("pk-busca").addEventListener("input", (e) => { busca = e.target.value; renderLista(); });
  }

  // edição em lote dos selecionados
  async function editarSelecionados(campo) {
    const todos = selecionados(), s = todos.filter((p) => !protegido(p)), ficam = todos.length - s.length;
    if (!s.length) { if (ficam) aviso(IDIOMA.t("Os {ficam} selecionados são importados: editam-se na página do projeto.", { ficam })); return; }
    const extra = ficam ? " " + IDIOMA.t("({n} importados ficam como estão)", { n: ficam }) : "";
    let v;
    if (campo === "desc") {
      v = await window.PEDIR.um(IDIOMA.t("Nova descrição para os {n} pontos pickados selecionados{extra}:", { n: s.length, extra }), s[0].desc || "");
      if (v === null || !v.trim()) return;
    } else {
      v = await window.PEDIR.um(IDIOMA.t("Origem para os {n} pontos pickados selecionados{extra}:", { n: s.length, extra }), s[0].origem || "", { obrigatorio: false, sugestoes: ORIGENS });
      if (v === null) return;
    }
    v = v.trim();
    const antes = s.map((p) => p[campo]);
    s.forEach((p) => (p[campo] = v));
    registar({
      nome: `${campo === "desc" ? "descrição" : "origem"} de ${s.length} pontos`,
      desfazer() { s.forEach((p, i) => (p[campo] = antes[i])); camada.sujo = true; },
      refazer() { s.forEach((p) => (p[campo] = v)); camada.sujo = true; },
    });
    camada.sujo = true; salvar(); atualizarTela();
    aviso(IDIOMA.t("{n} pontos alterados.", { n: s.length }) + (ficam ? " " + IDIOMA.t("{n} importados ficaram.", { n: ficam }) : "") + " " + IDIOMA.t("Ctrl+Z desfaz."));
  }
  // a câmara vai até um ponto (ou enquadra vários), mantendo a direção de onde se está a olhar
  function enquadrar(lista) {
    if (!lista.length) return;
    const xs = lista.map((p) => p.x), ys = lista.map((p) => p.y), zs = lista.map((p) => p.z);
    const c = new Vec3((Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2, (Math.min(...zs) + Math.max(...zs)) / 2);
    const raio = Math.max(8, Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), Math.max(...zs) - Math.min(...zs)));
    const view = viewer.scene.view, pos = view.position;
    let dx = pos.x - c.x, dy = pos.y - c.y, dz = pos.z - c.z;
    const d = Math.hypot(dx, dy, dz) || 1, dist = raio * 1.6;
    view.position.set(c.x + (dx / d) * dist, c.y + (dy / d) * dist, c.z + Math.max((dz / d) * dist, dist * 0.35));
    view.lookAt(c);
    camada.sujo = true;
  }
  function irPara(p) { enquadrar([p]); p.sel = true; camada.sujo = true; atualizarTela(); }

  function atualizarTela() {
    window.dispatchEvent(new Event("picker:mudou"));
    const modo = el("pk-modo");
    modo.textContent = modoPick ? IDIOMA.t("Pick ligado") : IDIOMA.t("Pick desligado");
    modo.className = modoPick ? "ligado" : "desligado";
    el("pk-num").value = proximoNumero;
    el("pk-contagem").textContent =
      pontos.length === 0 ? IDIOMA.t("Nenhum ponto ainda.") :
      pontos.length === 1 ? IDIOMA.t("1 ponto") : IDIOMA.t("{n} pontos", { n: pontos.length });
    atualizarBotoes();
    const ud = historico.desfazer[historico.desfazer.length - 1], ur = historico.refazer[historico.refazer.length - 1];
    el("pk-desfazer").disabled = !ud;
    el("pk-desfazer").title = ud ? IDIOMA.t("Desfazer: {nome} (Ctrl+Z)", { nome: ud.nome }) : IDIOMA.t("Nada para desfazer (Ctrl+Z)");
    el("pk-refazer").disabled = !ur;
    el("pk-refazer").title = ur ? IDIOMA.t("Refazer: {nome} (Ctrl+Y)", { nome: ur.nome }) : IDIOMA.t("Nada para refazer (Ctrl+Y)");
    renderLista();
    const ns = selecionados().length;
    el("pk-nsel").textContent = ns ? `${ns} selecionado${ns === 1 ? "" : "s"}` : "";
    el("pk-acoes-sel").hidden = !ns;
    renderArquivo();
    renderOrigens();
  }

  function atualizarBotoes() {
    const atual = el("pk-desc").value.trim();
    document.querySelectorAll("#pk-codigos button").forEach((b) => {
      b.classList.toggle("ativo", b.dataset.codigo === atual.split(" ")[0]);
    });
    // o que vai acontecer à cota do próximo ponto
    const r = regraAtiva(atual, false), cod = atual.split(/\s+/)[0] || "";
    el("pk-cota").classList.toggle("forcada", !!cotaForcada);
    el("pk-cota-info").innerHTML = !atual ? "" :
      (r.modo === "exato" ? `<strong>${escapar(cod)}</strong>: ` + IDIOMA.t("cota exata no ponto clicado.")
        : `<strong>${escapar(cod)}</strong>: ` + IDIOMA.t("{modo} num raio de {r} m.", { modo: NOMES_MODO[r.modo], r: String(r.raio).replace(".", IDIOMA.num(0.5, 1).charAt(1)) })) +
      (cotaForcada ? " " + IDIOMA.t("(forçada)") : "") + (r.modo !== "exato" ? " " + IDIOMA.t("Shift+clique: exata.") : "");
  }

  function renderLista() {
    const lista = el("pk-lista");
    lista.innerHTML = "";
    const q = busca.trim().toLowerCase();
    const base = q ? pontos.filter((p) => String(p.num).toLowerCase().includes(q) || String(p.desc || "").toLowerCase().includes(q)
                                      || String(p.origem || "").toLowerCase().includes(q)) : pontos;
    const recentes = base.slice(-MAX_LISTA).reverse();
    if (q) {
      const nota = document.createElement("div");
      nota.className = "pk-item"; nota.style.cssText = "display:block;color:#8b949c;font-size:12px;padding:4px 0;";
      nota.textContent = `${base.length} ${base.length === 1 ? "ponto encontrado" : "pontos encontrados"}` + (base.length > MAX_LISTA ? ` (a mostrar ${MAX_LISTA})` : "") + ".";
      lista.appendChild(nota);
    } else if (pontos.length > MAX_LISTA) {
      const nota = document.createElement("div");
      nota.className = "pk-item";
      nota.style.cssText = "display:block;color:#8b949c;font-size:12px;padding:4px 0;";
      nota.textContent = IDIOMA.t("A mostrar os {max} mais recentes de {n}. Todos continuam guardados e entram na exportação.", { max: MAX_LISTA, n: pontos.length });
      lista.appendChild(nota);
    }
    recentes.forEach((p) => {
      const linha = document.createElement("div");
      const imp = protegido(p);
      linha.className = "pk-item" + (p.sel ? " pk-sel" : "") + (p.exportado ? " pk-exp" : "") + (imp ? " pk-imp" : "");

      const marca = document.createElement("input");
      marca.type = "checkbox";
      marca.checked = !!p.sel;
      marca.title = IDIOMA.t("Selecionar o ponto {num}", { num: p.num });
      marca.addEventListener("change", () => { p.sel = marca.checked; camada.sujo = true; atualizarTela(); });

      const num = document.createElement("span");
      num.textContent = p.num;
      num.title = [imp ? IDIOMA.t("Importado de {fonte}", { fonte: nomeFonte(p) }) : "", p.exportado ? IDIOMA.t("Já exportado") : ""].filter(Boolean).join(" · ");

      const desc = document.createElement("input");
      desc.type = "text";
      desc.value = p.desc;
      desc.title = [p.origem ? IDIOMA.t("Origem: {o}", { o: p.origem }) : IDIOMA.t("Sem origem"),
                    p.nuvem ? IDIOMA.t("pickado em {nuvem}", { nuvem: p.nuvem.replace(/\.copc\.laz$/i, "") }) : "",
                    p.fonte ? IDIOMA.t("importado de {fonte}", { fonte: p.fonte.replace(/^csv:/, "") }) : ""].filter(Boolean).join(" · ");
      if (imp) {
        desc.readOnly = true;
        desc.title += " · " + IDIOMA.t("importado: edita-se na página do projeto");
      }
      desc.addEventListener("change", () => {
        const de = p.desc, para = desc.value.trim() || p.desc;
        desc.value = para;
        if (para === de) return;
        p.desc = para;
        registar({
          nome: IDIOMA.t("descrição de {num}", { num: p.num }),
          desfazer() { p.desc = de; camada.sujo = true; },
          refazer() { p.desc = para; camada.sujo = true; },
        });
        camada.sujo = true;
        salvar(); atualizarTela();
      });

      const z = document.createElement("span");
      z.className = "pk-z";
      z.textContent = p.z.toFixed(CASAS_DECIMAIS);

      const del = document.createElement("button");
      del.className = "pk-del";
      del.textContent = "✕";
      del.title = IDIOMA.t("Apagar ponto {num}", { num: p.num });
      del.disabled = imp;
      del.addEventListener("click", () => {
        const itens = tirarPontos([p]);
        registar({ nome: `apagar ${p.num}`, desfazer() { reporItens(itens); }, refazer() { tirarPontos([p]); } });
        salvar();
        atualizarTela();
        aviso(IDIOMA.t("Ponto {num} apagado. Ctrl+Z desfaz.", { num: p.num }));
      });

      const ir = document.createElement("button");
      ir.className = "pk-ir";
      ir.textContent = "◎";
      ir.title = IDIOMA.t("Ir para o ponto {num}", { num: p.num });
      ir.addEventListener("click", () => irPara(p));

      linha.append(marca, num, desc, z, ir, del);
      lista.appendChild(linha);
    });
  }

  // ---------- Utilidades ----------
  function registrarRecente() {
    const nuvem = new URLSearchParams(location.search).get("nuvem");
    if (!nuvem) return;
    fetch("/api/recentes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ nuvem }),
    }).catch(() => {}); // sem o servidor.py, só não regista
  }

  function lerFormato() {
    try {
      return localStorage.getItem("picker_formato") === "PENZD" ? "PENZD" : "PNEZD";
    } catch (e) {
      return "PNEZD";
    }
  }
  function el(id) {
    return document.getElementById(id);
  }

  let temporizadorAviso = null;
  function aviso(texto, ms = 3000) {
    const a = el("pk-aviso");
    a.textContent = texto;
    clearTimeout(temporizadorAviso);
    temporizadorAviso = setTimeout(() => (a.textContent = ""), ms);
  }

  function escapar(t) {
    return String(t).replace(/[&<>"']/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
    );
  }

  function carimboData() {
    const d = new Date();
    const z = (n) => String(n).padStart(2, "0");
    return d.getFullYear() + z(d.getMonth() + 1) + z(d.getDate()) + "_" + z(d.getHours()) + z(d.getMinutes());
  }
})();
