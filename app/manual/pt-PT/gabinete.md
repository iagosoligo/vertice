# Gabinete

O Gabinete é a página de trabalho de um projeto: pontos, superfícies, desenho CAD, cotas, parcelas, volumes, perfis e
a obra (estradas, rotundas, ligações, drenagem e ajustes). Abre-se no separador **Gabinete**, com um projeto escolhido no Início. Tudo o que
se faz fica guardado sozinho no projeto, e **Ctrl+Z** / **Ctrl+Y** desfazem e refazem. Vale para tudo
em qualquer separador, pela ordem em que foi feito, incluindo os pontos apagados; importar, digitar e editar pontos do projeto
ficam de fora.

O que se pode desfazer apaga-se sem perguntar, e aparece em baixo um aviso com o botão **Desfazer**. O que não tem volta
(superfícies, ficheiros, projetos) pergunta sempre e diz o que se perde. Em cima vê-se se está tudo guardado; **Ctrl+S** guarda já.

## Como está arrumado

- **Separadores em cima**: Pontos · Terreno · Referências · Desenho · Cotas · Parcelas · Análise · Obra · Vista. Cada um mostra as
  suas ferramentas numa fita por cima do desenho e abre o seu painel à direita. **Coluna** passa as ferramentas para a
  esquerda, como nas versões antigas.
- **Objetos** (à esquerda, Ctrl+Shift+O): a árvore do projeto — pontos e grupos, superfícies, camadas do CAD, parcelas,
  cotas, perfis, obra e referências. O olho mostra ou esconde; um clique abre o objeto; duplo clique aproxima-o.
- **Propriedades e Camadas** (à direita): o que está escolhido (linha, texto, bloco, parcela, cota, ponto ou objeto da
  obra), com os valores para editar; por baixo, as camadas do desenho.
  As Camadas abrem sozinhas no Desenho; nos outros separadores ficam só com o título, até clicar nele.
- **Projeto vazio:** no meio do desenho aparecem quatro botões para começar: importar pontos, digitar, importar um DXF
  ou tirar da nuvem.
- **Desfazer, Refazer e Ver tudo** estão na barra de cima, ao lado do "Guardado às…".
- **Linha de comando** (por baixo do desenho): escreva um comando (L, M, CO, O, TR, DI, PARCELA…; **?** mostra a lista)
  ou um ponto (`E,N`, `@dE,dN` ou `@dist<azimute`). Clicar na linha mostra as
  últimas respostas. Os atalhos de teclado funcionam em qualquer separador.
- **Seta (Selecionar)**, no princípio da fita e igual em todos os separadores: clique escolhe; num sítio vazio, dois
  cliques fazem um **retângulo** e arrastar faz um **laço** (para a direita só o que está inteiro lá dentro, para a
  esquerda também o cruzado). Shift junta, Ctrl tira. O **filtro** ao lado diz o que se escolhe (Tudo, Pontos, Desenho
  ou Cotas) e vale em todos os separadores. **Delete** apaga o que está escolhido; **Esc** larga a ferramenta e depois
  limpa a seleção. O botão do meio ou o direito movem a vista.

## Pontos e superfícies

1. Em **Pontos**, importe um CSV/TXT (P,N,E,Z,D ou P,E,N,Z,D), digite pontos ou exporte-os. Os **Grupos** escolhem
   pontos por código, número ou zona e dão-lhes estilo e camada.
   Desmarcar um grupo esconde os pontos dele na planta; **◉** mostra só esse grupo.
2. Em **Terreno → Superfícies**, crie uma superfície a partir dos pontos, dos keypoints de uma nuvem ou de um LandXML.
   Marque a que serve de **terreno** para as estradas (taludes, transversais e volumes).
3. **Edição** corrige a triangulação: virar arestas, apagar triângulos, tirar pontos, forçar arestas e aplicar
   linhas de quebra. **Ver** controla as curvas de nível e o que se mostra.

## Referências e ortofotos

O separador **Referências** tem todas as imagens por baixo do desenho, venham de onde vierem. A lista **No desenho** segue a
ordem em que se veem: o que está mais acima tapa o que está mais abaixo, e o satélite fica no fim.

- **+ Juntar…** abre uma imagem (GeoTIFF, JPG ou PNG com coordenadas), um PDF ou um DXF. **Escolher ortofoto…** define a
  ortofoto do projeto: é uma só e serve para ficheiros muito grandes.
- Em cada uma: o visto mostra ou esconde; a barra muda a **opacidade**; **◎** enquadra; **⟳** lê o ficheiro de novo; **▲** e
  **▼** trocam a ordem das imagens; **Tirar** tira-a do projeto, sem apagar o ficheiro. **Colocar por 2 pontos** acerta uma
  imagem sem coordenadas.
- **Feitas da nuvem** guarda as ortofotos e as plantas geradas neste projeto: **Acrescentar a imagem** põe-nas no desenho. **Apagar…** manda os ficheiros para a
  Reciclagem do Windows (numa drive de rede, apaga-os de vez) e tira a imagem do desenho.
- **Para o CAD…**, no cartão da ortofoto do projeto, prepara a ortofoto para o Civil 3D e o ZWCAD, que não abrem ficheiros BigTIFF. Por
  omissão saem blocos JPEG com um DXF que os põe no sítio (abra o DXF); também pode sair um só GeoTIFF comprimido. Pode
  escolher uma resolução mais leve ou só a zona à vista. Fica em `ortofotos_cad`, nas saídas do projeto.
- **Da nuvem…** tira da nuvem uma ortofoto à escala, vista de cima. Escolha a zona, a imagem (cor real,
  cinzento ou relevo) e o **realce**, que faz sobressair lancis, muros, taludes e telhados na própria imagem. Se quiser as
  linhas em vetor, ligue **Desenhar as arestas em linhas** e **Desenhar os edifícios**: saem num DXF, com cota, em camadas
  separadas. No fim, junte a imagem ao desenho e importe as linhas. Reveja-as: vegetação, entulho e viaturas também dão
  linhas, e os lancis baixos podem escapar nas nuvens de drone. Precisa do chão classificado.
  Na imagem, **Densidade vertical** mostra o que está por baixo dos telhados: quanto mais altura com pontos há num sítio, mais
  escuro fica. Paredes, pilares e postes saem escuros; chão e telhados, claros.
  **Desenhar as paredes** tira-as também em linhas, mesmo debaixo dos telhados. Reveja-as: contentores e camiões também saem.
  Zonas grandes com píxel fino saem partidas em blocos, mas **Acrescentar a imagem** insere-as inteiras, e o DXF também. Demoram
  alguns minutos.
  O **Píxel** vai de 0,2 a 50 cm. Abaixo de 1 cm só compensa em nuvens muito densas e perto do scanner: o Vértice avisa quando o
  píxel é mais fino do que a nuvem.

## Desenho, cotas e parcelas

- **Desenho** é o CAD: polilinhas, círculos, textos, blocos, hatch, e as ferramentas de modificar (mover, copiar,
  rodar, espelhar, offset, trim, extend, fillet, matriz…), com snaps, ortho e rastreio polar (F3, F8, F10, F11). As
  camadas da Biblioteca dão a cor e o tipo de linha. **Importar DXF…** traz um desenho do ZWCAD ou do AutoCAD.
- **Cotas** mede e cota distâncias, áreas, ângulos, rumos e coordenadas; as cotas saem no DXF da planta.
- **Parcelas**: ＋ Parcela (clique dentro de uma área fechada pelas linhas do CAD), a partir de uma polilinha,
  desmembrar (por linha, por área ou em loteamento) e unir; o **quadro de áreas** sai em CSV.

## Análise

- **Volumes**: escolha a superfície e o que comparar (outra superfície ou um plano), opcionalmente um polígono, e
  carregue em **Calcular volumes**. O mapa de corte e aterro e o **Relatório** (HTML para imprimir em PDF) mostram o
  resultado.
- **Perfis**: desenhe uma linha (ou dê coordenadas, ou um alinhamento) para ver o perfil longitudinal na doca, com
  transversais e volumes pelas transversais.
  A opção **Fechar as pontas como o Civil 3D** soma ainda meio intervalo para lá do fim da superfície:
  ligue-a só para comparar com relatórios feitos no Civil 3D.

## Obra

- **Estradas**: diretriz por PIs com raio e clotoide, rasante por PIVs, secção tipo com taludes até ao terreno,
  transversais, volumes e pontos de implantação (CSV e DXF). Um eixo também pode vir de uma polilinha de um DXF.
- **Rotundas** e **Ligações** ligam estradas (rotunda com ramos; entroncamento em T ou cruzamento com concordância
  dos bordos).
- **Drenagem**: coletores e valetas com caixas, sarjetas e entrega; a verificação diz onde a inclinação, o
  recobrimento ou a profundidade não cumprem.
- **Ajustes**: acertos de pormenor por cima da obra (cota de um ponto ou perfil de uma linha), que acompanham as
  alterações dos parâmetros.
- Tudo na Obra se guarda sozinho. Na **secção tipo**, o Esc e o ✕ perguntam o que fazer se houver mudanças por aplicar.

## Saídas

**Saídas ▾** junta as exportações: a planta em DXF (superfície, curvas, pontos e desenho, para o acabamento no ZWCAD),
os pontos em CSV, o LandXML, o Google Earth (KML) e o relatório. Os ficheiros de troca (CSV, TXT, LandXML, KML) saem
sempre com ponto decimal, seja qual for o idioma; os nomes das camadas e os códigos dos pontos não se traduzem.
