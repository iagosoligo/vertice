// idioma.test.js — o idioma.js tem de dar o mesmo que o idioma.py (casos em dados_idioma/casos.json).
const test = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const fs = require("node:fs");
const { criar } = require(path.join(__dirname, "..", "app", "idioma.js"));

const CASOS = JSON.parse(fs.readFileSync(path.join(__dirname, "dados_idioma", "casos.json"), "utf8"));
const dic = (id) => CASOS.dicionarios[id] || {};

test("t: tradução pela frase, contexto, marcadores e normalização", () => {
  for (const c of CASOS.t) assert.strictEqual(criar(c.idioma, dic(c.idioma)).t(c.frase, c.valores), c.esperado, JSON.stringify(c));
});

test("num: vírgula ou ponto conforme o idioma", () => {
  for (const c of CASOS.num) assert.strictEqual(criar(c.idioma).num(c.v, c.casas), c.esperado, JSON.stringify(c));
});

test("pk: PK de hoje em pt-PT/en, vírgula em es, estacas de 20 m em pt-BR", () => {
  for (const c of CASOS.pk) assert.strictEqual(criar(c.idioma).pk(c.d), c.esperado, JSON.stringify(c));
});

test("data: dd/mm/aaaa, ou aaaa-mm-dd em inglês", () => {
  for (const c of CASOS.data) {
    const [a, m, d] = c.data.split("-").map(Number);
    assert.strictEqual(criar(c.idioma).data(new Date(a, m - 1, d)), c.esperado, JSON.stringify(c));
  }
});

test("idioma desconhecido cai na origem", () => {
  const I = criar("xx", { "Gravar": "Save" });
  assert.strictEqual(I.atual, "pt-PT");
  assert.strictEqual(I.t("Gravar"), "Gravar");
});

test("dataHora: como o toLocaleString de hoje em pt-PT; aaaa-mm-dd hh:mm em inglês", () => {
  for (const c of CASOS.dataHora) assert.strictEqual(criar(c.idioma).dataHora(new Date(c.data)), c.esperado, JSON.stringify(c));
  const d = new Date(2026, 11, 16, 9, 5);
  assert.strictEqual(criar("pt-PT").dataHora(d), d.toLocaleString("pt-PT", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }));
});

test("locale de cada idioma (para o Intl)", () => {
  assert.deepStrictEqual(["pt-PT", "pt-BR", "en", "es"].map((i) => criar(i).locale), ["pt-PT", "pt-BR", "en-GB", "es-ES"]);
});
