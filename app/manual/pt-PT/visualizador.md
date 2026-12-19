# Visualizador

O Visualizador mostra as nuvens do projeto em 3D (Potree) e serve para picar pontos, ver cortes e afinar o solo. Os
painéis estão à esquerda; o botão direito do rato move a vista em qualquer ferramenta.

## Pick

Escolha um código (ou escreva uma descrição) e clique na nuvem para criar um ponto. As teclas mostradas no painel
escolhem o código e **P** liga ou desliga o pick.

| Tecla | O que faz |
|---|---|
| Shift+clique | usa a cota exata do ponto clicado |
| Alt + arrastar | move um ponto pickado (Esc cancela) |
| Ctrl+Z / Ctrl+Y | desfaz / refaz |

**Como se calcula a cota:** pela regra de cada código (Biblioteca) ou, para todos, exata, mediana do solo, mais alta
ou mais baixa num raio à volta do clique. Num degrau (lancil, murete), os códigos com cota "mais alta" ficam com o lado
de cima.

## Pontos e grupos

A lista dos pontos pickados e importados: procurar, selecionar, mudar a descrição ou a origem, exportar CSV/TXT
(sempre com ponto decimal) e **Arquivar** (tira-os da nuvem e da exportação, guardando-os à parte para repor). Os
pontos importados editam-se na página Projeto. Os grupos do projeto mostram-se, escondem-se e selecionam-se aqui.

## Camadas e vista

Ligar e desligar nuvens e classes, cor (real, intensidade, classificação, cor única), tamanho dos pontos,
vista de cima sem perspetiva, keypoints e o atalho **Abrir no Registo**.

## Cortes

- **Perfil:** dois cliques abrem o perfil vertical entre eles, numa janela em resolução total, onde também se pode picar.
- **Caixa de corte 3D:** só o que está dentro fica visível e pickável; os manípulos movem, esticam e giram a caixa.
- **Corte horizontal:** a nuvem vista de cima só entre duas alturas; as paredes ficam linhas e as esquinas nítidas.

## Solo

**Afinar e corrigir o solo:** escolha uma zona, veja o resultado do afinamento e corrija com polígonos ("passa a
solo" ou "deixa de ser solo") antes de aplicar à nuvem toda. As correções guardadas valem nos keypoints e no
afinamento da nuvem toda.
