# Biblioteca

A Biblioteca guarda as regras compartilhadas por todos os projetos: o que cada código de ponto faz, os estilos, os
blocos, as camadas e a configuração do desenho. Tem cinco modos: **Códigos de pontos · Estilos · Blocos · Camadas ·
Desenho**.

## Códigos de pontos

Os pontos cuja primeira palavra da descrição encaixa num código ficam com a camada e os estilos dele. Os códigos
aceitam `*` e `?` (por exemplo `AR*` ou `POSTE?`); o primeiro que encaixa vence, por isso a ordem conta. Para cada
código:

- camada, estilo de ponto e estilo de etiqueta;
- como se calcula a cota na marcação (exata, mediana do solo, mais alta, mais baixa);
- a **tecla** do atalho no picker do Visualizador.

**Testar uma descrição** mostra que código a pega. Os pontos com códigos que não estão aqui usam o estilo geral.

## Estilos

Estilos de ponto (X, cruz, círculo, bloco, X + bloco, sem símbolo) e de etiqueta (os campos, pela ordem em que
aparecem). Um estilo é usado por quantos códigos quiser: mudando-o aqui, mudam todos.

## Blocos

Os blocos compartilhados por todos os projetos: importados de um DXF (desenhados no ZWCAD com BLOCK) ou salvos a
partir do CAD do Escritório. Servem de símbolo de ponto nos estilos e podem ser inseridos no CAD.

## Camadas

As camadas padrão (nome, cor e tipo de linha), usadas no DXF e propostas no CAD, nos códigos, grupos e cotas.
**Trazer as camadas dos códigos** adiciona as que faltam.

## Desenho

A escala do desenho da planta e as alturas de texto, em mm no papel, para pontos, parcelas, perfis e o desenho CAD.
Opção: **etiquetas dos pontos como atributos de bloco** (editáveis no ZWCAD com ATTEDIT).

**Restaurar padrão** volta à biblioteca de origem (fica uma cópia `.bak` da atual).
