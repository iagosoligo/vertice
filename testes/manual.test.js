// manual.test.js — o conversor de Markdown do manual (app/manual_md.js).
const test = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const M = require(path.join(__dirname, "..", "app", "manual_md.js"));

const ver = (md, esperado) => assert.strictEqual(M.html(md), esperado);

test("títulos com id para as ligações", () => {
  ver("# Início", '<h1 id="inicio">Início</h1>');
  ver("## Criar um projeto", '<h2 id="criar-um-projeto">Criar um projeto</h2>');
  ver("### A fila: pausar", '<h3 id="a-fila-pausar">A fila: pausar</h3>');
});

test("parágrafos juntam linhas seguidas e separam-se por linhas em branco", () => {
  ver("uma linha\ne outra\n\nsegundo", "<p>uma linha e outra</p>\n<p>segundo</p>");
});

test("listas com - e numeradas", () => {
  ver("- um\n- dois", "<ul><li>um</li><li>dois</li></ul>");
  ver("1. um\n2. dois", "<ol><li>um</li><li>dois</li></ol>");
});

test("negrito, itálico, código e ligações dentro do texto", () => {
  ver("**forte** e *leve* e `x = 1`", "<p><strong>forte</strong> e <em>leve</em> e <code>x = 1</code></p>");
  ver("ver [a fila](#a-fila)", '<p>ver <a href="#a-fila">a fila</a></p>');
});

test("imagens", () => {
  ver("![O Início](inicio.png)", '<p><img src="inicio.png" alt="O Início"></p>');
});

test("blocos de código sem formatação por dentro", () => {
  ver("```\n**a** <b>\n```", "<pre><code>**a** &lt;b&gt;</code></pre>");
});

test("tabelas", () => {
  ver("| Botão | Faz |\n|---|---|\n| Abrir | abre |",
    "<table><thead><tr><th>Botão</th><th>Faz</th></tr></thead><tbody><tr><td>Abrir</td><td>abre</td></tr></tbody></table>");
});

test("o texto é escapado: nada de HTML vindo do Markdown", () => {
  ver("<script>alert(1)</script> & co", "<p>&lt;script&gt;alert(1)&lt;/script&gt; &amp; co</p>");
  ver('[x](javascript:alert(1))', '<p><a href="#">x</a></p>');
  ver('![a"b](c.png)', '<p><img src="c.png" alt="a&quot;b"></p>');
});
