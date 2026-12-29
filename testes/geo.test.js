// geo.test.js — testes da geometria pura (app/*_geo.js), com o executor de testes do node.
// Correr: node --test testes/   (ou python testes/correr.py, que corre tudo)
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const app = (m) => require(path.join(__dirname, "..", "app", m));

const perto = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ""} ${a} ≠ ${b} (tol ${tol})`);
const RET = [[0, 0], [100, 0], [100, 50], [0, 50]];

/* ------------------------------------------------------------------ parcela_divisao_geo */
test("divisão: áreas e caminho no contorno", () => {
  const G = app("parcela_divisao_geo.js");
  assert.equal(G.area(RET), 5000);
  assert.ok(G.areaAssinada(RET) > 0);
  assert.deepEqual(G.caminho(RET, { i: 0, t: 0.3 }, { i: 2, t: 0.7 }), [[30, 0], [100, 0], [100, 50], [30, 50]]);
  assert.equal(G.divisoriaValida(RET, { i: 0, t: 0.5 }, { i: 2, t: 0.5 }, []), null);
  assert.ok(G.divisoriaValida(RET, { i: 0, t: 0.5 }, { i: 0, t: 0.5 }, []));
});
test("divisão: pela área (paralela a um lado e a partir de um vértice)", () => {
  const G = app("parcela_divisao_geo.js");
  const r = G.porParalela(RET, 0, 1000);
  assert.ok(!r.erro, r.erro);
  perto(G.area(G.caminho(RET, r.a, r.b)) + 0, r.nova === 0 ? 1000 : 4000, 0.01);
  perto(r.distancia, 10, 1e-3, "distância ao lado (1000 m² / 100 m)");
  const v = G.porVertice(RET, 0, 1250);
  assert.ok(!v.erro, v.erro);
  perto(v.area, 1250, 0.01);
  assert.ok(G.porParalela(RET, 0, 6000).erro, "área maior que a parcela tem de dar erro");
});
test("divisão: por uma linha desenhada", () => {
  const G = app("parcela_divisao_geo.js");
  const r = G.porLinha(RET, [[30, -5], [35, 25], [30, 55]]);
  assert.ok(!r.erro, r.erro);
  assert.equal(r.meio.length, 1);
  assert.ok(G.porLinha(RET, [[30, 10], [30, 20]], 2).erro, "linha curta por dentro sem chegar ao contorno");
  const t = G.porLinha(RET, [[30, -5], [30, 55], [60, 55], [60, -5]]);
  assert.match(t.erro, /vezes/);
});
test("divisão: loteamento ao longo da frente", () => {
  const G = app("parcela_divisao_geo.js");
  const r = G.emLotes(RET, { i: 0, t: 0 }, { i: 1, t: 0 }, [1000, 1000, 1000, 1000]);
  assert.ok(!r.erro, r.erro);
  r.lotes.forEach((l, k) => { perto(l.area, 1000, 0.01); perto(l.testada, 20, 1e-3); perto(l.A[0], 20 * (k + 1), 1e-3); });
  perto(r.resto.area, 1000, 0.01);
  // a frente ao contrário conta da outra ponta
  const inv = G.emLotes(RET, { i: 1, t: 0 }, { i: 0, t: 0 }, [1000]);
  perto(inv.lotes[0].A[0], 80, 1e-3);
  // trapézio, cortes paralelos a um lado
  const TR = [[0, 0], [120, 10], [110, 70], [-10, 60]];
  const d = G.emLotes(TR, { i: 0, t: 0 }, { i: 1, t: 0 }, [1500, 1500], { dir: [-10, 60] });
  assert.ok(!d.erro, d.erro);
  for (const l of d.lotes) { perto(l.area, 1500, 0.01); const v = [l.B[0] - l.A[0], l.B[1] - l.A[1]]; perto(v[0] * 60 - v[1] * -10, 0, 1e-6, "corte paralelo ao lado"); }
  // não convexo
  const L = [[0, 0], [100, 0], [100, 30], [40, 30], [40, 80], [0, 80]];
  const nl = G.emLotes(L, { i: 0, t: 0 }, { i: 1, t: 0 }, [1200, 800, 500]);
  assert.ok(!nl.erro, nl.erro);
  perto(nl.lotes.reduce((s, l) => s + l.area, 0) + nl.resto.area, 5000, 0.05, "soma das partes");
  assert.match(G.emLotes(RET, { i: 0, t: 0 }, { i: 1, t: 0 }, [2000, 2000, 1500]).erro, /somam/);
});
test("divisão: a partir de um ponto de trás", () => {
  const G = app("parcela_divisao_geo.js");
  const r = G.porTras(RET, { i: 0, t: 0 }, { i: 1, t: 0 }, { i: 3, t: 0 }, 500);
  assert.ok(!r.erro, r.erro);
  perto(r.area, 500, 0.01); perto(r.testada, 20, 1e-3);
  assert.match(G.porTras(RET, { i: 0, t: 0 }, { i: 1, t: 0 }, { i: 2, t: 0.5 }, 4000).erro, /frente toda/);
  assert.match(G.porTras(RET, { i: 0, t: 0 }, { i: 1, t: 0 }, { i: 0, t: 0.5 }, 400).erro, /na frente/);
});
test("divisão: unir e nomes em sequência", () => {
  const G = app("parcela_divisao_geo.js");
  const xy = { a: [0, 0], b: [50, 0], c: [100, 0], d: [100, 50], e: [50, 50], f: [0, 50] };
  const r = G.uniao(["a", "b", "e", "f"], ["b", "c", "d", "e"], (k) => xy[k]);
  assert.ok(!r.erro, r.erro);
  perto(G.area(r.anel.map((k) => xy[k])), 5000, 1e-9);
  assert.deepEqual(G.nomesEmSequencia("Lote 9", "009", 2), [{ nome: "Lote 9", numero: "009" }, { nome: "Lote 10", numero: "010" }]);
  assert.deepEqual(G.nomesEmSequencia("Gleba", "", 2).map((n) => n.nome), ["Gleba 1", "Gleba 2"]);
});

/* ------------------------------------------------------------------ cad_geo */
test("CAD: área, perímetro, centroide e ponto dentro", () => {
  const C = app("cad_geo.js");
  perto(Math.abs(C.areaAssinada(RET)), 5000, 1e-9);
  assert.ok(C.dentroPol(10, 10, RET) && !C.dentroPol(110, 10, RET));
  const c = C.centroide(RET); perto(c[0], 50, 1e-9); perto(c[1], 25, 1e-9);
  const i = C.intersecao([0, 0], [10, 10], [0, 10], [10, 0]);
  perto(i.p[0], 5, 1e-9); perto(i.p[1], 5, 1e-9);
  assert.equal(C.intersecao([0, 0], [1, 0], [0, 1], [1, 1]), null);
});
test("CAD: círculo, tangentes, projeção e ângulo polar (snaps e rastreio)", () => {
  const C = app("cad_geo.js");
  const circ = { pts: Array.from({ length: 72 }, (_, k) => { const g = (2 * Math.PI * k) / 72; return [5 + 3 * Math.cos(g), -2 + 3 * Math.sin(g), 7]; }), fechada: true, circulo: true };
  const k = C.circuloDe(circ); perto(k.c[0], 5, 1e-9); perto(k.c[1], -2, 1e-9); perto(k.c[2], 7, 1e-9); perto(k.r, 3, 1e-9);
  const t = C.tangentes([0, 0], [10, 0], 5);                 // de (0,0) ao círculo de centro (10,0), raio 5: tangência a 60°
  assert.equal(t.length, 2);
  for (const q of t) { perto(Math.hypot(q[0] - 10, q[1]), 5, 1e-9); perto((q[0] - 10) * q[0] + q[1] * q[1], 0, 1e-9); }   // raio ⟂ tangente
  assert.deepEqual(C.tangentes([10, 1], [10, 0], 5), []);    // dentro: nenhuma
  const pr = C.projetarReta([0, 0], [1, 0], [4, 3]); perto(pr.p[0], 4, 1e-12); perto(pr.p[1], 0, 1e-12); perto(pr.d, 3, 1e-12); perto(pr.t, 4, 1e-12);
  assert.equal(C.anguloPolar([0, 0], [10, 9.6], 15), 45);
  assert.equal(C.anguloPolar([0, 0], [10, -0.5], 15), 0);
  assert.equal(C.anguloPolar([0, 0], [-1, -10], 90), 270);
});
test("CAD: edição — alongar, dividir, alinhar, chanfro e repetidas", () => {
  const C = app("cad_geo.js"), r6 = (v) => Math.round(v * 1e6) / 1e6;
  const L = [[0, 0, 0], [10, 0, 0], [10, 10, 10]];
  assert.deepEqual(C.alongar(L, false, 5).at(-1).map(r6), [10, 15, 15]);       // prolonga o último troço (com a cota)
  assert.deepEqual(C.alongar(L, false, -12).map((p) => p.map(r6)), [[0, 0, 0], [8, 0, 0]]);   // come um troço inteiro
  assert.deepEqual(C.alongar(L, true, 2)[0].map(r6), [-2, 0, 0]);
  assert.equal(C.alongar(L, false, -25), null);
  assert.deepEqual(C.distanciasDivisao(20, { partes: 4 }), [5, 10, 15]);
  assert.deepEqual(C.distanciasDivisao(20, { passo: 6 }), [6, 12, 18]);
  const pa = C.pontosAoLongo({ pts: L, fechada: false }, [5, 15]);
  assert.deepEqual(pa[0].p.map(r6), [5, 0, 0]); assert.equal(pa[0].ang, 0);
  assert.deepEqual(pa[1].p.map(r6), [10, 5, 5]); assert.equal(pa[1].ang, 90);
  const al = C.alinhamento([0, 0], [100, 100], [10, 0], [100, 120], true);        // roda 90° e escala 2
  perto(al.rot, 90, 1e-9); perto(al.k, 2, 1e-9); assert.deepEqual(al.f([10, 0]).map(r6), [100, 120]); assert.deepEqual(al.f([0, 5]).map(r6), [90, 100]);
  const ch = C.chanfro([0, 10], [0, 0], [10, 0], 2, 3); assert.deepEqual(ch.map((p) => p.slice(0, 2).map(r6)), [[0, 2], [3, 0]]);
  assert.equal(C.chanfro([0, 1], [0, 0], [10, 0], 2, 3), null);
  const q = (id, pts, fechada = false, camada = "0") => ({ id, pts, fechada, camada });
  const rep = C.linhasRepetidas([q("a", [[0, 0], [5, 0]]), q("b", [[5, 0.0005], [0, 0]]), q("c", [[0, 0], [5, 0]], false, "X"),
    q("d", [[0, 0], [1, 0], [1, 1]], true), q("e", [[1, 1], [1, 0], [0, 0]], true), q("f", [[0, 0], [5, 1]])]);
  assert.deepEqual(rep, ["b", "e"]);
  assert.deepEqual(C.semVerticesRepetidos([[0, 0], [0, 0.0001], [1, 0], [0, 0]], true), [[0, 0], [1, 0]]);
});
test("CAD: paralela (offset) a uma linha", () => {
  const C = app("cad_geo.js");
  const o = C.offset({ pts: [[0, 0, 0], [10, 0, 0], [10, 10, 0]], fechada: false }, 1);     // à esquerda
  const op = o.pts || o;
  assert.deepEqual(op.map((p) => p.slice(0, 2)).map((p) => p.map((v) => Math.round(v * 1e6) / 1e6)), [[0, 1], [9, 1], [9, 10]]);
});
test("CAD: região fechada pelas linhas (parcelas vivas), com ilha", () => {
  const C = app("cad_geo.js");
  const lin = (pts, fechada = false) => ({ pts: pts.map((p) => [...p, 0]), fechada, camada: "0" });
  const linhas = [lin([[0, 0], [100, 0], [100, 50]]), lin([[100, 50], [0, 50], [0, 0]]), lin([[50, 0], [50, 50]]),
                  lin([[10, 10], [20, 10], [20, 20], [10, 20]], true)];
  const r = C.regiaoEm(linhas, 70, 25);
  assert.ok(Array.isArray(r), "encontra a região da direita");
  perto(Math.abs(C.areaAssinada(r)), 2500, 1e-6);
  const ri = C.regiaoComIlhasEm(linhas, 30, 30);
  perto(C.areaComIlhas(ri), 2500 - 100, 1e-6, "região da esquerda sem a ilha");
});

/* ------------------------------------------------------------------ estrada_geo */
test("estrada: diretriz em reta e com curva circular", () => {
  const E = app("estrada_geo.js");
  const reta = E.diretriz([{ x: 0, y: 0 }, { x: 300, y: 400 }]);
  assert.ok(!reta.erro); perto(reta.comprimento, 500, 1e-9);
  const pt = E.avaliarDiretriz(reta.els, 250); perto(pt.xy[0], 150, 1e-6); perto(pt.xy[1], 200, 1e-6);
  // ângulo reto com R = 100 e sem clotoides: comprimento = 2·(200 − 100) + π·100/2
  const c = E.diretriz([{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 200, }].map((p, i) => (i === 1 ? { ...p, R: 100 } : p)));
  assert.ok(!c.erro, c.erro);
  perto(c.comprimento, 2 * 100 + (Math.PI * 100) / 2, 1e-6);
  const fim = E.avaliarDiretriz(c.els, c.comprimento); perto(fim.xy[0], 200, 1e-6); perto(fim.xy[1], 200, 1e-6);
  const pr = E.projetarNaDiretriz(c, 50, -3);
  assert.ok(pr && Math.abs(Math.abs(pr.dist) - 3) < 1e-3 && Math.abs(pr.d - 50) < 1e-3, `ponto a 3 m do eixo, PK 50: ${JSON.stringify(pr)}`);
});
test("estrada: clotoide e rasante", () => {
  const E = app("estrada_geo.js");
  const [x, y] = E.clotoide(10, 100);                     // l pequeno: x ≈ l, y ≈ l³/(6A²)
  perto(x, 10, 1e-4); perto(y, 1000 / 60000, 1e-6);
  const r = E.rasante([{ d: 0, z: 100 }, { d: 100, z: 105 }, { d: 200, z: 100 }], 200);
  assert.ok(!r.erro, r.erro);
  perto(r.cota(50), 102.5, 1e-9); perto(r.cota(150), 102.5, 1e-9);
});

/* ------------------------------------------------------------------ sigef_geo */
test("SIGEF: área no SGL, inverso geodésico e formatos", () => {
  const S = app("sigef_geo.js");
  // ~100 m × 100 m perto de Jacutinga (MG): a área no SGL fica muito perto de 10 000 m²
  const lat0 = -22.28, lon0 = -46.61, dLat = 100 / 110760, dLon = 100 / (111320 * Math.cos((lat0 * Math.PI) / 180));
  const geo = [[lat0, lon0, 850], [lat0, lon0 + dLon, 850], [lat0 + dLat, lon0 + dLon, 850], [lat0 + dLat, lon0, 850]];
  const p = S.calcularParcela(geo);
  assert.ok(Math.abs(p.area - 10000) < 60, `área ${p.area}`);
  assert.equal(p.lados.length, 4);
  // 1° de latitude no equador (GRS80): 110 574,4 m
  perto(S.inverso(0, 0, 1, 0).dist, 110574.389, 0.01);
  perto(S.inverso(0, 0, 0, 1).az, 90, 1e-6);
  assert.equal(S.gms(22.5, 2), "22°30'00,00\"");
  assert.equal(S.gms(-22.5, 2, true), "-22°30'00,00\"");
  assert.ok(S.codigoValido("ABCD-M-00001") && !S.codigoValido("AB-M-1"));
});

/* ------------------------------------------------------------------ registo_geo */
test("registo: recupera uma transformação rígida conhecida", () => {
  const R = app("registo_geo.js");
  const M = R.mult(R.translacao(10, -5, 2), R.rodarZ(17, [5, 5]));
  const src = [[0, 0, 0], [50, 0, 1], [0, 40, 2], [30, 30, 0], [10, 5, 7]];
  const pares = src.map((s) => ({ s, t: R.aplicar(M, s) }));
  const r = R.ajustar(pares, "rigido");
  assert.ok(r && r.M, "ajustou");
  for (const p of pares) { const q = R.aplicar(r.M, p.s); for (let k = 0; k < 3; k++) perto(q[k], p.t[k], 1e-6); }
});

test("CAD: círculo por 3 pontos (raio e diâmetro de arcos)", () => {
  const C = app("cad_geo.js");
  const k = C.circuloPor3([13, 40], [10 + 3 * Math.cos(1), 40 + 3 * Math.sin(1)], [10, 43]);
  perto(k.c[0], 10, 1e-9); perto(k.c[1], 40, 1e-9); perto(k.r, 3, 1e-9);
  assert.equal(C.circuloPor3([0, 0], [1, 1], [2, 2]), null);   // alinhados: não é arco
});

/* ------------------------------------------------------------------ voos_geo (Planeador de Voos) */
const VO = [-8.4, 41.55], VKX = 111320 * Math.cos((VO[1] * Math.PI) / 180);
const vll = (x, y) => [VO[0] + x / VKX, VO[1] + y / 110540];             // metros locais → lon/lat
const vxy = (c) => [(c[0] - VO[0]) * VKX, (c[1] - VO[1]) * 110540];
const varea = (anel) => Math.abs(anel.map(vxy).reduce((s, a, i, l) => { const b = l[(i + 1) % l.length]; return s + a[0] * b[1] - b[0] * a[1]; }, 0) / 2);
const vcomp = (l) => l.map(vxy).reduce((s, p, i, q) => (i ? s + Math.hypot(p[0] - q[i - 1][0], p[1] - q[i - 1][1]) : 0), 0);

test("voos: encaixe nos vértices antes dos lados", () => {
  const G = app("voos_geo.js");
  const alvos = { vertices: [[100, 100]], lados: [[[0, 0], [200, 0]]] };
  assert.deepEqual(G.encaixar([105, 103], alvos).pt, [100, 100]);
  assert.equal(G.encaixar([105, 103], alvos).tipo, "vertice");
  const l = G.encaixar([50, 6], alvos);
  assert.equal(l.tipo, "lado"); assert.deepEqual(l.pt, [50, 0]);
  assert.equal(G.encaixar([50, 30], alvos), null);
  assert.equal(G.encaixar([50, 6], alvos, 5), null, "fora da tolerância");
});
test("voos: dividir uma área por uma reta", () => {
  const G = app("voos_geo.js");
  const Q = [vll(0, 0), vll(100, 0), vll(100, 100), vll(0, 100)];
  const r = G.cortarPoligono(Q, vll(30, -50), vll(30, 10));             // reta vertical em x = 30, prolongada
  assert.equal(r.length, 2);
  perto(varea(r[0]), 7000, 2, "o maior primeiro"); perto(varea(r[1]), 3000, 2);
  assert.equal(G.cortarPoligono(Q, vll(150, 0), vll(150, 10)).length, 1, "reta fora da área");
  assert.equal(G.cortarPoligono(Q, vll(0, 0), vll(100, 0)).length, 1, "reta sobre um lado");
  // U côncavo: uma reta horizontal pelas duas hastes dá três pedaços
  const U = [vll(0, 0), vll(90, 0), vll(90, 100), vll(60, 100), vll(60, 30), vll(30, 30), vll(30, 100), vll(0, 100)];
  const u = G.cortarPoligono(U, vll(-10, 60), vll(10, 60));
  assert.equal(u.length, 3);
  perto(u.reduce((s, a) => s + varea(a), 0), varea(U), 2, "a soma das áreas é a área inicial");
  perto(varea(u[1]), 1200, 2); perto(varea(u[2]), 1200, 2);
  // a reta pode passar por um vértice
  const t = G.cortarPoligono(Q, vll(0, 0), vll(100, 100));
  assert.equal(t.length, 2); perto(varea(t[0]), 5000, 2); perto(varea(t[1]), 5000, 2);
});
test("voos: dividir um eixo por uma reta", () => {
  const G = app("voos_geo.js");
  const L = [vll(0, 0), vll(100, 0), vll(100, 100)];
  const r = G.cortarEixo(L, vll(50, -10), vll(50, 10));
  assert.equal(r.length, 2);
  perto(vcomp(r[0]), 50, 0.05); perto(vcomp(r[1]), 150, 0.05);
  assert.deepEqual(r[0][r[0].length - 1], r[1][0], "os troços tocam-se");
  assert.equal(G.cortarEixo(L, vll(-10, 50), vll(110, 50)).length, 2);
  assert.equal(G.cortarEixo(L, vll(-10, 0), vll(-10, 10)).length, 1, "reta que não atravessa");
  const Z = [vll(0, 0), vll(100, 0), vll(100, 20), vll(0, 20)];           // passa duas vezes na reta x = 50
  const z = G.cortarEixo(Z, vll(50, -5), vll(50, 5));
  assert.equal(z.length, 3); perto(z.reduce((s, l) => s + vcomp(l), 0), 220, 0.05);
  assert.equal(G.cortarEixo(L, vll(100.2, -5), vll(100.2, 5)).length, 1, "troço de 0,2 m cola-se ao vizinho");
});
test("voos: reta recortada à caixa do ecrã", () => {
  const G = app("voos_geo.js");
  assert.deepEqual(G.retaNaCaixa([10, 10], [20, 10], 0, 0, 100, 50), [[0, 10], [100, 10]]);
  assert.equal(G.retaNaCaixa([10, 80], [20, 80], 0, 0, 100, 50), null);
});

/* ------------------------------------------------------------------ gnss_geo (separador GNSS) */
test("gnss_geo: Web Mercator normalizado, ida e volta e enquadrar", () => {
  const G = app("gnss_geo.js");
  assert.deepEqual(G.lonlatParaMundo(0, 0), [0.5, 0.5]);
  const [x, y] = G.lonlatParaMundo(-47.88, -15.95);
  const [lon, lat] = G.mundoParaLonlat(x, y);
  perto(lon, -47.88, 1e-9, "lon");
  perto(lat, -15.95, 1e-9, "lat");
  assert.ok(G.lonlatParaMundo(0, 60)[1] < 0.5, "norte para cima (y menor)");
  const v = G.zoomPara([-48.5, -16.5, -47.5, -15.5], 800, 600);
  perto(v.cx, G.lonlatParaMundo(-48, 0)[0], 1e-9, "centro x");
  assert.ok(v.zoom > 5 && v.zoom < 12, `zoom ${v.zoom}`);
  const um = G.zoomPara([-8.83, 41.69, -8.83, 41.69], 800, 600);
  assert.ok(um.zoom <= 16, "um só ponto não faz zoom infinito");
});

/* ------------------------------------------------------------------ voos_geo: linhas elétricas */
test("voos: linhas perto do eixo", () => {
  const G = app("voos_geo.js");
  const eixo = [vll(0, 0), vll(500, 0)];
  const linhas = [{ id: 1, coords: [vll(0, 30), vll(500, 30)] }, { id: 2, coords: [vll(0, 150), vll(500, 150)] }];
  const r = G.linhasPerto(eixo, false, linhas, 100);
  assert.equal(r.length, 1, "a de 150 m fica de fora");
  assert.equal(r[0].id, 1); perto(r[0].d, 30, 0.5); assert.equal(r[0].cruza, false);
});
test("voos: linha de vão longo cruza o eixo", () => {
  const G = app("voos_geo.js");
  const r = G.linhasPerto([vll(0, 0), vll(500, 0)], false, [{ id: 7, coords: [vll(250, -400), vll(250, 400)] }], 100);
  assert.deepEqual(r, [{ id: 7, d: 0, cruza: true }]);
});
test("voos: linha dentro da área", () => {
  const G = app("voos_geo.js");
  const Q = [vll(0, 0), vll(200, 0), vll(200, 200), vll(0, 200)];
  const r = G.linhasPerto(Q, true, [{ id: 3, coords: [vll(50, 50), vll(150, 60)] }], 100);
  assert.equal(r.length, 1); assert.equal(r[0].d, 0);
  const fora = G.linhasPerto(Q, true, [{ id: 4, coords: [vll(260, 0), vll(260, 200)] }], 100);
  perto(fora[0].d, 60, 0.5); assert.equal(fora[0].cruza, false);
});
test("voos: distância da descolagem às linhas", () => {
  const G = app("voos_geo.js");
  const r = G.distPontoLinhas(vll(100, 40), [{ id: 9, coords: [vll(0, 0), vll(500, 0)] }, { id: 8, coords: [vll(0, 400), vll(500, 400)] }]);
  assert.equal(r.id, 9); perto(r.d, 40, 0.5);
  assert.equal(G.distPontoLinhas(vll(0, 0), []), null);
});

/* ------------------------------------------------------------------ matricula_geo (restituir matrículas) */
test("matrícula: números, ângulos, rumos e áreas", () => {
  const M = app("matricula_geo.js");
  assert.equal(M.lerNumero("7.502.645,000"), 7502645);
  assert.equal(M.lerNumero("10,2956m"), 10.2956);
  perto(M.lerAngulo(`150°56'43"`), 150 + 56 / 60 + 43 / 3600, 1e-12);
  perto(M.lerAngulo("150 56 43"), 150.94527777, 1e-6);
  assert.equal(M.lerAngulo("0°00'00\""), 0);
  assert.equal(M.lerRumo("45°30' NE"), 45.5);
  assert.equal(M.lerRumo("S 45°30' W"), 225.5);
  assert.equal(M.lerRumo("SO 10°00'"), 190);
  assert.equal(M.lerRumo("N 10°00' O"), 350);
  assert.equal(M.lerRumo("SE 30°"), 150);
  assert.ok(Number.isNaN(M.lerRumo("95° NE")));
  assert.equal(M.lerArea("com área de 05,69,79ha (cinco hectares…)"), 56979);
  assert.equal(M.lerArea("Área de 12,3456 ha"), 123456);
  assert.equal(M.lerArea("951,93 metros quadrados"), 951.93);
});
test("matrícula: tabela em colunas, início, área e confrontantes por troço", () => {
  const M = app("matricula_geo.js");
  // um retângulo de 100 × 50 com a tabela em duas colunas (como nas certidões)
  const t = `com área de 0,50 ha
P01-P02 90°00'00" 100,0000m P03-P04 270°00'00" 100,0000m
P02-P03 180°00'00" 50,0000m P04-P01 0°00'00" 50,0000m
Coordenadas do vértice P01: posição X: 300.000,000 e posição Y: 7.500.000,000
P01-P03 Estrada Municipal
P03-P01 Fazenda Vizinha (Mat. 99)`;
  const r = M.lerTexto(t);
  assert.deepEqual(r.lados.map((l) => l.de), ["P01", "P02", "P03", "P04"]);
  assert.deepEqual(r.inicio, [300000, 7500000]);
  assert.equal(r.area, 5000);
  assert.deepEqual(r.lados.map((l) => l.conf), ["Estrada Municipal", "Estrada Municipal", "Fazenda Vizinha (Mat. 99)", "Fazenda Vizinha (Mat. 99)"]);
  const p = M.percorrer(r.inicio, r.lados, M.azimutes(r.lados, "azimute"));
  perto(p.fecho.erro, 0, 1e-6);
  perto(p.area, 5000, 1e-6);
  assert.deepEqual(p.pts[2].map((v) => Math.round(v)), [300100, 7499950]);
});
test("matrícula: memorial em texto corrido (SIGEF e certidões antigas)", () => {
  const M = app("matricula_geo.js");
  const r = M.lerTexto(`Inicia-se a descrição deste perímetro no vértice ABCD-M-0001, de coordenadas N 7.502.645,000 m e E 363.483,000 m;
    deste, segue confrontando com Estrada Municipal, com azimute de 150°56'43" e distância de 10,30 m, até o vértice ABCD-P-0002;
    deste, segue confrontando com Rio Pardo, com rumo de 71°33'54" NE e distância de 6,32 m, até o vértice ABCD-V-0003.`);
  assert.deepEqual(r.inicio, [363483, 7502645]);
  assert.deepEqual(r.lados.map((l) => [l.de, l.para, l.tipo, l.dist, l.conf]), [
    ["ABCD-M-0001", "ABCD-P-0002", "azimute", 10.3, "Estrada Municipal"], ["ABCD-P-0002", "ABCD-V-0003", "rumo", 6.32, "Rio Pardo"]]);
  const r2 = M.lerTexto(`ponto 18, deste confrontando neste trecho comMat. 1.058 José e Rio, seguindo com distância de 67,5765 m e azimuteplano de 217°21'48"chega-se ao ponto 35`);
  assert.deepEqual([r2.lados[0].de, r2.lados[0].para, r2.lados[0].conf], ["18", "35", "Mat. 1.058 José e Rio"]);
});
test("matrícula: ângulos horários e internos, Bowditch e lado suspeito", () => {
  const M = app("matricula_geo.js");
  const quad = [{ valor: "0", dist: 100 }, { valor: "90", dist: 100 }, { valor: "90", dist: 100 }, { valor: "90", dist: 100 }];
  // percurso anti-horário (E, N, W, S): o interno é o ângulo horário da ré para a vante
  assert.deepEqual(M.azimutes(quad, "horario", 90).map(Math.round), [90, 0, 270, 180]);
  assert.deepEqual(M.azimutes(quad, "interno", 90).map(Math.round), [90, 0, 270, 180]);
  // percurso horário (E, S, W, N): o interno escolhe o outro sentido pelo fecho
  assert.deepEqual(M.azimutes(quad, "interno", 90).length, 4);
  const hor = M.azimutes(quad, "interno", 0).map(Math.round);
  perto(M.percorrer([0, 0], quad, hor).fecho.erro, 0, 1e-6);
  // uma distância errada: o erro é paralelo a esse lado; Bowditch fecha
  const lados = [{ dist: 100.5 }, { dist: 50 }, { dist: 100 }, { dist: 50 }];
  const r = M.percorrer([0, 0], lados, [90, 180, 270, 0]);
  perto(r.fecho.erro, 0.5, 1e-9);
  const s = M.suspeitos(lados, [90, 180, 270, 0], r.fecho);
  assert.deepEqual(s.map((x) => x.i).sort(), [0, 2]);
  const b = M.distribuirBowditch(r);
  perto(b.pts[0][0], 0, 1e-9);
  perto(b.area, 100.25 * 50, 0.5);
});

test("matrícula: encaixe por pares (Helmert), lote com lados e área, curvas e alqueires", () => {
  const M = app("matricula_geo.js");
  // encaixe: 1 par só desloca; 2 pares rodam (sem escala); com escala livre
  const T1 = M.helmert([{ de: [0, 0], para: [10, 20] }]);
  assert.deepStrictEqual(T1.aplicar([5, 0]).map((v) => +v.toFixed(9)), [15, 20]);
  const T2 = M.helmert([{ de: [0, 0], para: [100, 200] }, { de: [10, 0], para: [100, 210] }]);
  assert.ok(Math.abs(T2.rotacao - 270) < 1e-9 && Math.abs(T2.escala - 1) < 1e-12 && T2.rms < 1e-9);
  const T3 = M.helmert([{ de: [0, 0], para: [0, 0] }, { de: [10, 0], para: [10.01, 0] }], true);
  assert.ok(Math.abs(T3.escala - 1.001) < 1e-9);
  // lote 10 × 10 com 100 m² → quadrado; com mais área do que cabe → erro
  const q = M.loteLadosArea([10, 10, 10, 10], 100);
  assert.strictEqual(q.solucoes.length, 1);
  q.solucoes[0].angulos.forEach((a) => assert.ok(Math.abs(a - 90) < 1e-3));
  assert.match(M.loteLadosArea([10, 10, 10, 10], 120).erro, /não chega/);
  // trapézio-ish real (Mogi Guaçu, lote 66.352): duas soluções convexas, ambas com a área certa
  const l = M.loteLadosArea([18.52, 53.26, 18.43, 52.95], 951.93);
  assert.strictEqual(l.solucoes.length, 2);
  l.solucoes.forEach((s) => { assert.ok(s.convexo); assert.ok(Math.abs(M.areaAssinada(s.pts) - 951.93) < 1e-4); });
  // com a frente em arco (raio 50, abaulado para fora): a corda é menor e a área do segmento entra na conta
  const c = M.loteLadosArea([18.52, 53.26, 18.43, 52.95], 951.93, [50, 0, 0, 0]);
  const s0 = c.solucoes[0];
  assert.ok(Math.abs(Math.hypot(s0.pts[1][0], s0.pts[1][1]) - M.corda(18.52, 50)) < 1e-9);
  assert.ok(Math.abs(M.areaAssinada(s0.pts) + M.segmento(18.52, 50) - 951.93) < 1e-4);
  // pontos do arco: abaulado para fora de um anel anti-horário = à direita da corda (y < 0 para a corda de (0,0) a (10,0))
  M.arco([0, 0], [10, 0], 10, 4).forEach((p) => assert.ok(p[1] < 0 && Math.abs(Math.hypot(p[0] - 5, p[1] - Math.sqrt(75)) - 10) < 1e-9));
  assert.strictEqual(M.lerArea("2,5 alqueires mineiros"), 121000);
  assert.strictEqual(M.lerArea("1 alqueire paulista"), 24200);
});

test("matrícula: texto do OCR (símbolos trocados, linhas em falta, votação e escolha pelo fecho) e lotes por medidas", () => {
  const M = app("matricula_geo.js");
  // ângulos: o "°" lido como 0 ou como letras; ambíguo (35° ou 350°) → alternativas; distâncias sem vírgula ou com letras
  assert.strictEqual(M.anguloOcr("150056'43-").valor, "150°56'43\"");
  assert.strictEqual(M.anguloOcr("4500000\"").valor, "45°00'00\"");
  assert.strictEqual(M.anguloOcr("8CF32'16-").valor, "8°32'16\"");
  assert.deepStrictEqual(M.anguloOcr("8CF32'16-").alternativas, ["8°32'16\"", "80°32'16\""]);
  assert.deepStrictEqual(M.anguloOcr("35003?16-").alternativas, ["35°03'16\"", "350°03'16\""]);
  assert.strictEqual(M.anguloOcr("oooo•oo-"), null);
  assert.strictEqual(M.distanciaOcr("36.4S03", 4), "36,4503");
  assert.strictEqual(M.distanciaOcr("302275", 4), "30,2275");
  assert.strictEqual(M.distanciaOcr("8.761 I", 4), "8,7611");
  assert.strictEqual(M.distanciaOcr("828", 4), null);
  // tabela em 2 colunas com nomes trocados (PIO, P6S), uma linha ilegível e uma em falta (P04)
  const ocr = "POI-P02   90000000\"   10.0000m   P03-P04 ilegível\n"
    + "P02-P03   18000000'   1O,0000m\nP05-POl  0000000-  10,0000m\nP04-P05   27000000*   100000m\nárea de OS,01,00ha";
  const c = M.limparOcr(ocr);
  const r = M.lerTexto(c.texto);
  assert.deepStrictEqual(r.lados.map((l) => l.de), ["P01", "P02", "P03", "P04", "P05"]);
  assert.strictEqual(r.lados[2].valor, "");                       // P03-P04: ilegível, fica para completar
  assert.ok(Number.isNaN(r.lados[2].dist));
  assert.strictEqual(r.lados[3].dist, 10);                         // "100000m" → 10,0000 pelas casas das outras
  assert.strictEqual(r.area, 50100);
  // votação: 3 leituras, a mais votada ganha; onde discordam, a dúvida vai para o fecho
  const q = (a2, d3) => ({ lados: [
    { de: "P1", para: "P2", valor: "90°00'00\"", dist: 10 }, { de: "P2", para: "P3", valor: a2, dist: 10 },
    { de: "P3", para: "P4", valor: "270°00'00\"", dist: d3 }, { de: "P4", para: "P1", valor: "0°00'00\"", dist: 10 }], duvidas: [] });
  const v = M.votarOcr([q("18°00'00\"", 10), q("180°00'00\"", 10), q("180°00'00\"", 16)]);
  assert.strictEqual(v.lados[1].valor, "180°00'00\"");
  assert.strictEqual(v.lados[2].dist, 10);
  const w = M.votarOcr([q("18°00'00\"", 10), q("180°00'00\"", 10)]);   // empate → a principal, mas com dúvida
  assert.strictEqual(w.lados[1].valor, "18°00'00\"");
  const res = M.resolverDuvidas(w.lados, w.duvidas);
  assert.strictEqual(res.lados[1].valor, "180°00'00\"");
  assert.ok(res.erro < 1e-9);
  // lote urbano por medidas (certidão de Mogi Guaçu, lida por OCR)
  const lt = M.lerLote("com a área de 951,93 metros quadrados e de forma irregular, mede 18,52 metros em seguimento de curva, de frente "
    + "para a Avenida Brasil; 53,26 metros do lado direito de quem da Avenida olha para o imóvel, confrontando com o lote 23; "
    + "52,95 metros do lado esquerdo confrontando com o lote 25; 18,43 metros no fundo confrontando com o lote 27. Este lote fica");
  assert.deepStrictEqual(lt.lados.map((l) => [l.dist, l.conf, l.curva]),
    [[18.52, "Avenida Brasil", true], [53.26, "lote 23", false], [18.43, "lote 27", false], [52.95, "lote 25", false]]);
  assert.strictEqual(lt.area, 951.93);
  assert.strictEqual(M.lerLote("150°56'43\" 10,2956m"), null);
});

test("IGRF-14: declinação magnética (valores de referência) e datas", () => {
  const I = app("igrf.js"), M = I.ler(require("fs").readFileSync(require("path").join(__dirname, "..", "app", "igrf14coeffs.txt"), "utf8"));
  assert.strictEqual(M.epocas[0], 1900);
  assert.strictEqual(M.nmax, 13);
  // calculadora do NOAA (IGRF): Boulder 2020 ≈ 8,2° E; Londres 2020 ≈ 0°; São Paulo 2020 ≈ 21,5° W
  const D = (lat, lon, ano) => I.campo(M, lat, lon, 0, ano).D;
  assert.ok(Math.abs(D(40.015, -105.27, 2020) - 8.2) < 0.2);
  assert.ok(Math.abs(D(51.5, -0.13, 2020)) < 0.3);
  assert.ok(Math.abs(D(-23.55, -46.63, 2020) + 21.5) < 0.3);
  assert.ok(D(-22.44, -46.35, 1975) > -18 && D(-22.44, -46.35, 1975) < -15);      // mais pequena há 50 anos
  assert.throws(() => D(0, 0, 1899), /1900/);
  assert.ok(Math.abs(I.anoDecimal("1978") - 1978.5) < 1e-9);
  assert.ok(Math.abs(I.anoDecimal("01/07/1978") - (1978 + 181 / 365)) < 1e-9);
  assert.ok(Math.abs(I.anoDecimal("1978-07-01") - I.anoDecimal("01/07/1978")) < 1e-12);
  assert.ok(Math.abs(I.anoDecimal("03/1978") - (1978 + 2.5 / 12)) < 1e-9);
  assert.ok(Number.isNaN(I.anoDecimal("ontem")));
});

/* ------------------------------------------------------------------ notas_geo (notas devolutivas dos cartórios) */
test("notas: partir a nota nas exigências e classificar", () => {
  const N = app("notas_geo.js");
  const nota = [
    "CARTÓRIO DE REGISTRO DE IMÓVEIS DE BUENO BRANDÃO - MG",
    "NOTA DEVOLUTIVA",
    "Protocolo nº 12.345        Data: 03/11/2026",
    "Apresentante: Fulano. Título: requerimento de retificação de área (Lei 6.015, art. 213, II).",
    "Para o registro, cumprir as seguintes exigências:",
    "1) Apresentar a anuência dos confrontantes, com firma reconhecida, conforme art. 213, 1) e seguintes",
    "da Lei 6.015/73.",
    "2. Esclarecer a divergência de área entre a matrícula (5,6979 ha) e o memorial descritivo.",
    "3 - Juntar a ART do responsável técnico, quitada.",
    "Bueno Brandão, 03 de novembro de 2026. O Oficial.",
  ].join("\n");
  const r = N.partirExigencias(nota);
  assert.strictEqual(r.cabecalho.protocolo, "12.345");
  assert.strictEqual(r.cabecalho.data, "03/11/2026");
  assert.match(r.cabecalho.cartorio, /Registro de Im[óo]veis de Bueno Brand[ãa]o/i);
  assert.deepStrictEqual(r.exigencias.map((e) => e.n), ["1", "2", "3"]);
  assert.match(r.exigencias[0].texto, /firma reconhecida, conforme art\. 213, 1\) e seguintes da Lei 6\.015\/73\.$/);
  assert.doesNotMatch(r.exigencias[2].texto, /O Oficial/);                 // o fecho da nota não é exigência
  assert.deepStrictEqual(r.exigencias.map((e) => N.tipoExigencia(e.texto)), ["anuencia", "area", "art"]);
  // sem itens numerados: uma exigência só, com o texto todo
  const u = N.partirExigencias("Falta apresentar o CCIR do exercício atual e a prova de quitação do ITR.");
  assert.strictEqual(u.exigencias.length, 1);
  assert.strictEqual(N.tipoExigencia(u.exigencias[0].texto), "ccir_itr");
  // outras marcas de itens: a), I -, Item 1, Exigência 2
  assert.deepStrictEqual(N.partirExigencias("a) Juntar o memorial descritivo assinado.\nb) Apresentar a planta.").exigencias.map((e) => e.n), ["a", "b"]);
  assert.deepStrictEqual(N.partirExigencias("I - Qualificar o proprietário.\nII - Juntar a certidão.").exigencias.map((e) => e.n), ["I", "II"]);
  assert.deepStrictEqual(N.partirExigencias("Exigência 1: X.\nExigência 2: Y.").exigencias.map((e) => e.n), ["1", "2"]);
  const t = (s) => N.tipoExigencia(s);
  assert.strictEqual(t("Apresentar a planta e o memorial descritivo conforme a certificação"), "memorial_planta");
  assert.strictEqual(t("Juntar a certidão de certificação do SIGEF/INCRA"), "certificacao");
  assert.strictEqual(t("Informar o CPF e o estado civil do proprietário e a qualificação do cônjuge"), "qualificacao");
  assert.strictEqual(t("Indicar a matrícula ou transcrição dos imóveis confrontantes"), "confrontantes");
  assert.strictEqual(t("Recolher os emolumentos complementares"), "outros");
  assert.match(N.respostaSugerida("area", { medida: "5,6998 ha", registrada: "5,6979 ha", diferenca: "+0,03 %" }), /5,6998 ha/);
  assert.ok(N.TIPOS.anuencia);
});

/* ------------------------------------------------------------------ voos_geo: linhas executadas (voos já voados) */
test("voos: linha executada que cruza ou acompanha os voos", () => {
  const G = app("voos_geo.js");
  const alvos = [
    { id: "eixo", area: false, geo: [vll(0, 0), vll(1000, 0)] },
    { id: "ao-lado", area: false, geo: [vll(0, 300), vll(1000, 300)] },
    { id: "area", area: true, geo: [vll(2000, 0), vll(2200, 0), vll(2200, 200), vll(2000, 200)] },
    { id: "longe", area: true, geo: [vll(5000, 0), vll(5200, 0), vll(5200, 200)] },
  ];
  // um traço curto a atravessar o eixo
  let r = G.voosExecutados(alvos, [[vll(500, -40), vll(500, 40)]], 50);
  assert.deepEqual(r.map((x) => x.id), ["eixo"]); assert.equal(r[0].motivo, "cruza");
  // a acompanhar o eixo a 20 m (sem o cruzar)
  r = G.voosExecutados(alvos, [[vll(100, 20), vll(900, 20)]], 50);
  assert.deepEqual(r.map((x) => x.id), ["eixo"]); assert.equal(r[0].motivo, "acompanha"); perto(r[0].fracao, 0.89, 0.01);   // 54 m a 946 m (a 20 m do eixo, meia largura 50 m)
  // só 30 % do eixo: não conta
  assert.deepEqual(G.voosExecutados(alvos, [[vll(0, 20), vll(300, 20)]], 50), []);
  // dentro da área (sem tocar nos lados) e a atravessar um lado
  assert.deepEqual(G.voosExecutados(alvos, [[vll(2050, 50), vll(2150, 150)]], 50).map((x) => x.id), ["area"]);
  assert.deepEqual(G.voosExecutados(alvos, [[vll(1900, 100), vll(2100, 100)]], 50).map((x) => [x.id, x.motivo]), [["area", "cruza"]]);
  // várias linhas de uma vez; sem linhas, nada
  assert.deepEqual(G.voosExecutados(alvos, [[vll(500, -40), vll(500, 40)], [vll(500, 260), vll(500, 340)]], 50).map((x) => x.id), ["eixo", "ao-lado"]);
  assert.deepEqual(G.voosExecutados(alvos, [], 50), []);
});

/* ---- volumes e obra: sólidos de valor exato conhecido ---- */
const BL_OBRA = {
  plat: { id: "plat", nome: "Plataforma", parametros: [], passos: [{ tipo: "fixo", a: "5", b: "0", codigo: "BORDO" }] },
  pav: { id: "pav", nome: "Pavimento", parametros: [], passos: [{ tipo: "fixo", a: "5", b: "0", codigo: "BORDO" }],
         camadas: [{ material: "BB", espessura: "0,1" }, { material: "ABGE", espessura: "0,4" }] },
  tal: { id: "tal", nome: "Talude", parametros: [{ nome: "arredondamento", valor: 0 }], passos: [{ tipo: "terreno", a: "1", b: "1.5" }] },
};
const secObra = (b, z0, ter) => app("seccao_geo").calcularSeccao({ simetrica: true, direita: [{ bloco: b }, { bloco: "tal" }] }, BL_OBRA, z0, ter);
const areaPol = (p) => p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a[0] * b[1] - a[1] * b[0]; }, 0) / 2;

test("secção: áreas exatas em aterro, corte, encosta e com pavimento", () => {
  const plano = [[-50, 0], [50, 0]];
  let a = secObra("plat", 2, plano).areas; perto(a.aterro, 26, 1e-3); perto(a.corte, 0, 1e-9);     // (10 + 16) / 2 · 2
  a = secObra("plat", -2, plano).areas; perto(a.corte, 24, 1e-3); perto(a.aterro, 0, 1e-9);        // (10 + 14) / 2 · 2
  a = secObra("plat", 0, [[-50, -5], [50, 5]]).areas;                                              // encosta a 10 %
  perto(a.corte, 1.25 / 0.9, 1e-3); perto(a.aterro, 1.25 / 0.85, 1e-3);
  a = secObra("pav", 2, plano).areas; perto(a.aterro, 21, 5e-3); perto(a.materiais.BB, 1, 1e-9); perto(a.materiais.ABGE, 4, 1e-9);
});

test("volumes por secções: áreas médias, camadas e troço interrompido", () => {
  const G = app("seccao_geo"), s = (d, corte, aterro, quebra) => ({ d, areas: { corte, aterro, materiais: { BB: 1 } }, quebra });
  let v = G.volumes([s(0, 10, 0), s(20, 20, 4), s(30, 0, 4)]).at(-1);
  perto(v.vol_corte, 400, 1e-9); perto(v.vol_aterro, 80, 1e-9); perto(v.vol_materiais.BB, 30, 1e-9);
  v = G.volumes([s(0, 10, 0), s(50, 10, 0), s(110, 10, 0, true), s(160, 10, 0)]).at(-1);           // rotunda entre 50 e 110
  perto(v.vol_corte, 1000, 1e-9); perto(v.vol_materiais.BB, 100, 1e-9);
});

test("rotunda: a malha cobre exatamente o contorno, sem triângulos virados", () => {
  const G = app("rotunda_geo");
  const base = { Re: 20, anel: 7, galgavel: 2, comprimento: 20, transversal: 2, plano: { z0: 100, i: 1, dir: 0 } };
  const ramos = [0, 90, 180, 275].map((az) => ({ az, entrada: 4, saida: 4.5, ilheu: 2, Rentrada: 15, Rsaida: 20 }));
  for (const rot of [{ ...base, ramos: [] }, { ...base, ramos }]) {
    const g = G.geometria(rot), m = G.malha(rot, g, 0.5), as = m.tri.map((t) => areaPol(t.map((i) => m.pontos[i])));
    assert.deepEqual(g.avisos, []); assert.ok(as.every((a) => a > -1e-9));
    perto(as.reduce((x, y) => x + y, 0), areaPol(G.contorno(g, 0.5)) - Math.PI * 121, 0.1);        // menos o miolo (raio 11)
  }
  const g = G.geometria({ ...base, ramos: [] });
  perto(G.cota(base, g, 13, 0), 100 - 0.13, 1e-9); perto(G.cota(base, g, 20, 0), 100 - 0.2 - 0.14, 1e-9);
});

test("ligação: concordância tangente e triangulação com a área do polígono", () => {
  const G = app("ligacao_geo"), c = G.concordancia([0, 0], [1, 0], [0, 1], [0, 0], [0, 1], [1, 0], 10);
  perto(c.C[0], 10, 1e-9); perto(c.C[1], 10, 1e-9); perto(c.T1[0], 10, 1e-9); perto(c.T1[1], 0, 1e-9); perto(c.T2[0], 0, 1e-9);
  const L = [[0, 0], [10, 0], [10, 4], [4, 4], [4, 10], [0, 10]];                                  // em L: 64 m²
  perto(G.triangular(L).reduce((s, t) => s + areaPol(t.map((i) => L[i])), 0), 64, 1e-9);
});

test("drenagem: soleiras e inclinações para jusante e para montante", () => {
  const G = app("drenagem_geo"), ctx = { cota: () => 100 }, caixas = [{ nome: "A", x: 0, y: 0 }, { nome: "B", x: 50, y: 0 }, { nome: "C", x: 50, y: 30 }];
  let r = G.calcular({ caixas, trocos: [{ i: -1 }, { i: -2 }], calculo: "jusante" }, ctx);
  [98.5, 98, 97.4].forEach((z, k) => perto(r.caixas[k].soleira, z, 1e-9)); perto(r.comprimento, 80, 1e-9);
  r = G.calcular({ caixas: caixas.slice(0, 2), trocos: [{ i: -1 }, { i: -2 }], calculo: "montante", entrega: {}, queda: 0.1 },
                 { ...ctx, recetora: { x: 50, y: 30, soleira: 97 } });
  perto(r.caixas[1].soleira, 97.7, 1e-9); perto(r.caixas[0].soleira, 98.2, 1e-9); perto(r.trocos[1].s1, 97.1, 1e-9);
  r = G.calcular({ caixas: caixas.slice(0, 2), trocos: [{ i: 1 }] }, ctx);
  assert.ok(r.verif.some((v) => v.nivel === "erro"));                                              // a subir: contrapendente
});

/* ------------------------------------------------------------------ pilhas_geo */
test("pilhas: área, altura, volumes, subtotais e total", () => {
  const G = app("pilhas_geo.js");
  const trap = [[1, 100], [3, 103], [19, 103], [21, 100]];
  perto(G.area(trap), 54, 1e-9); perto(G.comprimento(trap), 20, 1e-9); perto(G.altura(trap), 3, 1e-4);
  perto(G.area(trap.slice().reverse()), 54, 1e-9);
  assert.equal(G.cruza(trap), false);
  assert.equal(G.cruza([[0, 0], [2, 2], [2, 0], [0, 2]]), true);
  const c = (id, esp) => ({ id, esp, pts: trap });
  const R = G.resumo([{ id: "a", coef: 0.6, colunas: [c("1", 2.5), c("2", 2)] }, { id: "b", coef: null, colunas: [c("3", 1), c("4", null)] }]);
  perto(R.pilhas[0].volume, 54 * 4.5, 1e-9); perto(R.pilhas[0].solido, 54 * 4.5 * 0.6, 1e-9);
  perto(R.volume, 54 * 5.5, 1e-9);
  assert.equal(R.solido, null, "com uma pilha sem coeficiente não há total sólido");
  assert.equal(R.faltam, 1);
});
test("pilhas: o contorno acompanha o eixo encurtado, prolongado ou invertido", () => {
  const G = app("pilhas_geo.js"), e = (x0, y0, x1, y1) => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 } });
  const de = e(0, 0, 30, 40), pts = [[10, 1], [20, 5], [30, 1]];
  for (const para of [e(-3, -4, 33, 44), e(3, 4, 27, 36), e(30, 40, 0, 0)]) {
    const q = G.passar(pts, G.mesmoEixo(de, para));
    pts.forEach((p, i) => { const a = G.mundo(de, p[0]), b = G.mundo(para, q[i][0]); perto(a[0], b[0], 1e-9); perto(a[1], b[1], 1e-9); assert.equal(q[i][1], p[1]); });
  }
  assert.equal(G.mesmoEixo(de, e(-2, 1.5, 28, 41.5)), null, "coluna ao lado, a 2,5 m");
  assert.equal(G.mesmoEixo(de, e(60, 80, 90, 120)), null, "mais adiante na mesma reta");
});
test("pilhas: contorno sugerido num chão inclinado, com falha e pontos soltos", () => {
  const G = app("pilhas_geo.js");
  let k = 1; const rnd = () => (k = (k * 16807) % 2147483647) / 2147483647;
  const L = 26, chao = (s) => 50 + 0.03 * s, h = (s) => s < 3 || s > 23 ? 0 : Math.min(3, (s - 3) * 1.5, (23 - s) * 1.5), S = [], Z = [];
  for (let i = 0; i < 12000; i++) { const s = rnd() * L; if (s > 12 && s < 12.3) continue; S.push(s); Z.push(chao(s) + h(s) + (rnd() - 0.5) * 0.06); }
  for (let i = 0; i < 6; i++) { S.push(5 + i * 2.7); Z.push(62); }
  const c = G.sugerir(S, Z, L), certo = 3 * (20 - 2);
  perto(G.area(c), certo, certo * 0.02, "área");
  perto(c[0][0], 3.2, 0.25); perto(c[c.length - 1][0], 22.8, 0.25);
  assert.ok(c.length < 30 && !G.cruza(c), String(c.length));
  assert.equal(G.sugerir(S, S.map(chao), L), null, "só chão: não há coluna");
});

test("eixo em polilinha: distâncias, paralelas, dobrar o contorno e reconhecer o mesmo eixo", () => {
  const E = app("eixo_geo.js"), G = app("pilhas_geo.js"), q = (x, y) => ({ x, y });
  const e = { a: q(0, 0), meio: [q(10, 0)], b: q(10, 20) }, f = E.projetor(e);
  assert.equal(E.comprimento(e), 30);
  assert.deepEqual(f(5, 1), [5, 1]); assert.deepEqual(f(8, 12), [22, 2]); assert.deepEqual(f(12, 12), [22, -2]);
  perto(f(13, -4)[0], 10, 1e-9, "por fora da dobra fica no vértice"); perto(f(13, -4)[1], -5, 1e-9);
  assert.deepEqual(E.ponto(e, 15), [10, 5]); assert.deepEqual(E.ponto(e, -2), [-2, 0]);
  const p = E.paralelo(e, 2);
  assert.deepEqual([p.a, p.meio[0], p.b].map((v) => [v.x, v.y]), [[0, 2], [8, 2], [8, 20]]);
  const reta = { a: q(0, 0), b: q(10, 0) };
  assert.deepEqual(E.projetor(reta)(-3, 2), [-3, 2]);
  const c = [[5, 1], [8, 4], [25, 4], [28, 1]], d = E.dobrar(c, e);
  assert.deepEqual(d, [[5, 1], [8, 4], [10, 4], [25, 4], [28, 1], [10, 1]]);
  perto(G.area(d), G.area(c), 1e-9);
  const inv = { a: e.b, meio: e.meio, b: e.a }, m = G.mesmoEixo(e, inv);
  perto(G.passar(c, m)[0][0], 25, 1e-9);
  assert.equal(G.mesmoEixo(e, { a: e.a, b: e.b }), null); assert.equal(G.mesmoEixo(e, p), null);
});
