# Visualizador

O Visualizador mostra as nuvens do projeto em 3D (Potree) e serve para picar pontos, ver cortes e afinar o solo. Os
painéis estão à esquerda; o botão direito do rato move a vista em qualquer ferramenta.

## Pick

O Visualizador abre com o pick **desligado**: ligue-o na barra de cima, ou com **P**, para marcar pontos.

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
pontos importados editam-se na página Projeto. Os grupos do projeto mostram-se, escondem-se e selecionam-se aqui. Desmarcar um grupo
esconde os pontos dele, também nos perfis e no corte horizontal; **◉** mostra só esse grupo.

## Camadas e vista

Ligar e desligar nuvens e classes, cor (real, intensidade, classificação, cor única), tamanho dos pontos,
vista de cima sem perspetiva, keypoints e o atalho **Abrir no Registo**.

## Cortes

- **Perfil:** dois cliques abrem o perfil vertical entre eles, numa janela em resolução total, onde também se pode picar.
- **Caixa de corte 3D:** só o que está dentro fica visível e pickável; os manípulos movem, esticam e giram a caixa.
- **Corte horizontal:** a nuvem vista de cima só entre duas alturas; as paredes ficam linhas e as esquinas nítidas.
- **Planta para o CAD:** no fundo dessa janela, guarda o corte como imagem à escala e DXF, com as paredes já
  desenhadas (os pilares redondos e as curvas saem como círculos e arcos). Escolha a área, o píxel e a cor e carregue em **Gerar**. Reveja as paredes: móveis e zonas sem pontos dão
  linhas a mais ou falhas. Nos pisos de cima use **Cota fixa**. No Gabinete, está em Referências → **Feitas da nuvem**.
- **Fachada ou corte para o CAD:** abra o perfil ao longo da fachada (o A à sua esquerda) com 1 a 2 m de largura e
  carregue em **Para o CAD…**. Para um corte pelo edifício, use 10 a 20 cm. Sai uma imagem à escala e um DXF com as linhas,
  em que X é a distância desde A e Y é a cota.
- **Pilhas de madeira** (**Medir pilhas…**): o volume de cada coluna de toros é a área do contorno no perfil × a espessura
  (o comprimento dos toros).
  1. **Perfil da coluna:** dois cliques na nuvem ao longo da coluna, a começar e a acabar no chão, um pouco para fora.
     Se a pilha fizer curva, use **Perfil curvo**: clique nos vértices pelo **meio** da coluna e acabe com Enter ou o botão direito.
     O perfil sai desenrolado ao longo dessa polilinha. No bloco Perfil, **Perfil por polilinha** faz o mesmo para qualquer coisa.
  2. **Sugerir contorno** propõe-no pelos pontos, com a base em reta entre o chão das duas pontas; confirme-o sempre. Ou **Desenhar
     contorno**: clique à volta (cola aos pontos; Shift: livre) e feche com Enter ou no 1.º vértice.
  3. Corrija: arrastar um vértice move-o, arrastar o meio de um lado cria outro, o botão direito apaga.
  4. Escreva a **Espessura (m)** e passe à seguinte com **Coluna ▶**, que anda uma espessura para o lado.
  A tabela dá as parciais, o subtotal por pilha e o total. O volume é o **empilhado**, com os vazios; escreva o coeficiente da pilha
  para ter também o sólido. **Exportar tudo** guarda um Excel com fórmulas, dois DXF e um relatório com imagens: deixe
  a vista 3D como a quer ver no relatório.

## Solo

**Afinar e corrigir o solo:** escolha uma zona, veja o resultado do afinamento e corrija com polígonos ("passa a
solo" ou "deixa de ser solo") antes de aplicar à nuvem toda. As correções guardadas valem nos keypoints e no
afinamento da nuvem toda.
