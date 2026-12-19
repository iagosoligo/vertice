# Visualizador

O Visualizador mostra as nuvens do projeto em 3D (Potree) e serve para marcar pontos, ver cortes e refinar o solo. Os
painéis ficam à esquerda; o botão direito do mouse move a vista em qualquer ferramenta.

## Marcar

Escolha um código (ou escreva uma descrição) e clique na nuvem para criar um ponto. As teclas mostradas no painel
escolhem o código e **P** liga ou desliga a marcação.

| Tecla | O que faz |
|---|---|
| Shift+clique | usa a cota exata do ponto clicado |
| Alt + arrastar | move um ponto marcado (Esc cancela) |
| Ctrl+Z / Ctrl+Y | desfaz / refaz |

**Como se calcula a cota:** pela regra de cada código (Biblioteca) ou, para todos, exata, mediana do solo, mais alta
ou mais baixa num raio em volta do clique. Num degrau (meio-fio, mureta), os códigos com cota "mais alta" ficam com o
lado de cima.

## Pontos e grupos

A lista dos pontos marcados e importados: buscar, selecionar, mudar a descrição ou a origem, exportar CSV/TXT
(sempre com ponto decimal) e **Arquivar** (tira-os da nuvem e da exportação, guardando-os à parte para restaurar). Os
pontos importados são editados na página Projeto. Os grupos do projeto são mostrados, ocultados e selecionados aqui.

## Camadas e vista

Ligar e desligar nuvens e classes, cor (real, intensidade, classificação, cor única), tamanho dos pontos,
vista de cima sem perspectiva, keypoints e o atalho **Abrir no Registro**.

## Cortes

- **Perfil:** dois cliques abrem o perfil vertical entre eles, numa janela em resolução total, onde também se pode marcar.
- **Caixa de corte 3D:** só o que está dentro fica visível e marcável; as alças movem, esticam e giram a caixa.
- **Corte horizontal:** a nuvem vista de cima só entre duas alturas; as paredes viram linhas e as esquinas ficam nítidas.

## Solo

**Refinar e corrigir o solo:** escolha uma zona, veja o resultado do refinamento e corrija com polígonos ("passa a
solo" ou "deixa de ser solo") antes de aplicar à nuvem inteira. As correções salvas valem nos keypoints e no
refinamento da nuvem inteira.
