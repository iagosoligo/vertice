# Visualizador

O Visualizador mostra as nuvens do projeto em 3D (Potree) e serve para marcar pontos, ver cortes e refinar o solo. Os
painéis ficam à esquerda; o botão direito do mouse move a vista em qualquer ferramenta.

## Marcar

O Visualizador abre com a marcação **desligada**: ligue-a na barra de cima, ou com **P**, para marcar pontos.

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
pontos importados são editados na página Projeto. Os grupos do projeto são mostrados, ocultados e selecionados aqui. Desmarcar um grupo
oculta os pontos dele, também nos perfis e no corte horizontal; **◉** mostra só esse grupo.

## Camadas e vista

Ligar e desligar nuvens e classes, cor (real, intensidade, classificação, cor única), tamanho dos pontos,
vista de cima sem perspectiva, keypoints e o atalho **Abrir no Registro**.

## Cortes

- **Perfil:** dois cliques abrem o perfil vertical entre eles, numa janela em resolução total, onde também se pode marcar.
- **Caixa de corte 3D:** só o que está dentro fica visível e marcável; as alças movem, esticam e giram a caixa.
- **Corte horizontal:** a nuvem vista de cima só entre duas alturas; as paredes viram linhas e as esquinas ficam nítidas.
- **Planta para o CAD:** no fim dessa janela, salva o corte como imagem em escala e DXF, com as paredes já
  desenhadas (os pilares redondos e as curvas saem como círculos e arcos). Escolha a área, o pixel e a cor e clique em **Gerar**. Revise as paredes: móveis e zonas sem pontos geram
  linhas a mais ou falhas. Nos andares de cima use **Cota fixa**. No Gabinete, está em Referências → **Feitas da nuvem**.
- **Fachada ou corte para o CAD:** abra o perfil ao longo da fachada (o A à sua esquerda) com 1 a 2 m de largura e
  clique em **Para o CAD…**. Para um corte pelo edifício, use 10 a 20 cm. Sai uma imagem em escala e um DXF com as linhas,
  em que X é a distância desde A e Y é a cota.
- **Pilhas de madeira** (**Medir pilhas…**): o volume de cada coluna de toras é a área do contorno no perfil × a espessura
  (o comprimento das toras).
  1. **Perfil da coluna:** dois cliques na nuvem ao longo da coluna, começando e terminando no chão, um pouco para fora.
     Se a pilha fizer curva, use **Perfil curvo**: clique nos vértices pelo **meio** da coluna e termine com Enter ou o botão direito.
     O perfil sai desenrolado ao longo dessa polilinha. No bloco Perfil, **Perfil por polilinha** faz o mesmo para qualquer coisa.
  2. **Sugerir contorno** o propõe pelos pontos, com a base em reta entre o chão das duas pontas; confira-o sempre. Ou **Desenhar
     contorno**: clique em volta (gruda nos pontos; Shift: livre) e feche com Enter ou no 1º vértice.
  3. Corrija: arrastar um vértice o move, arrastar o meio de um lado cria outro, o botão direito exclui.
  4. Digite a **Espessura (m)** e passe à seguinte com **Coluna ▶**, que anda uma espessura para o lado.
  A tabela dá as parciais, o subtotal por pilha e o total. O volume é o **empilhado**, com os vazios; digite o coeficiente da pilha
  para ter também o sólido. **Exportar tudo** salva um Excel com fórmulas, dois DXF e um relatório com imagens: deixe
  a vista 3D como quer vê-la no relatório.

## Solo

**Refinar e corrigir o solo:** escolha uma zona, veja o resultado do refinamento e corrija com polígonos ("passa a
solo" ou "deixa de ser solo") antes de aplicar à nuvem inteira. As correções salvas valem nos keypoints e no
refinamento da nuvem inteira.
