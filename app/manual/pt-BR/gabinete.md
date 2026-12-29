# Escritório

O Escritório é a página de trabalho de um projeto: pontos, superfícies, desenho CAD, cotas, parcelas, volumes, perfis
e a obra (estradas, rotatórias, ligações, drenagem e ajustes). Abre-se na aba **Escritório**, com um projeto escolhido
no Início. Tudo o que você faz é salvo sozinho no projeto, e **Ctrl+Z** / **Ctrl+Y** desfazem e refazem. Vale para tudo em
qualquer aba, pela ordem em que foi feito, incluindo os pontos apagados; importar, digitar e editar pontos do projeto
ficam de fora.

O que se pode desfazer é excluído sem perguntar, e aparece embaixo um aviso com o botão **Desfazer**. O que não tem volta
(superfícies, arquivos, projetos) sempre pergunta e diz o que se perde. Em cima vê-se se tudo está salvo; **Ctrl+S** salva na hora.

## Como está organizado

- **Abas em cima**: Pontos · Terreno · Referências · Desenho · Cotas · Parcelas · Análise · Obra · Vista. Cada uma mostra as suas
  ferramentas numa faixa acima do desenho e abre o seu painel à direita. **Coluna** passa as ferramentas para a
  esquerda, como nas versões antigas.
- **Objetos** (à esquerda, Ctrl+Shift+O): a árvore do projeto — pontos e grupos, superfícies, camadas do CAD, parcelas,
  cotas, perfis, obra e referências. O olho mostra ou oculta; um clique abre o objeto; duplo clique o aproxima.
- **Propriedades e Camadas** (à direita): o que está selecionado (linha, texto, bloco, parcela, cota, ponto ou objeto
  da obra), com os valores para editar; embaixo, as camadas do desenho.
  As Camadas abrem sozinhas em Desenho; nas outras abas ficam só com o título, até você clicar nele.
- **Projeto vazio:** no meio do desenho aparecem quatro botões para começar: importar pontos, digitar, importar um DXF
  ou tirar da nuvem.
- **Desfazer, Refazer e Ver tudo** ficam na barra de cima, ao lado do horário do último salvamento.
- **Linha de comando** (embaixo do desenho): digite um comando (L, M, CO, O, TR, DI, PARCELA…; **?** mostra a lista)
  ou um ponto (`E,N`, `@dE,dN` ou `@dist<azimute`). Clicar na linha mostra as
  últimas respostas. Os atalhos de teclado funcionam em qualquer aba.
- **Seta (Selecionar)**, no início da faixa e igual em todas as abas: clique seleciona; em um lugar vazio, dois
  cliques fazem um **retângulo** e arrastar faz um **laço** (para a direita só o que está inteiro dentro, para a
  esquerda também o que é cruzado). Shift adiciona, Ctrl remove. O **filtro** ao lado diz o que se seleciona (Tudo,
  Pontos, Desenho ou Cotas) e vale em todas as abas. **Delete** apaga o que está selecionado; **Esc** larga a
  ferramenta e depois limpa a seleção. O botão do meio ou o direito movem a vista.

## Pontos e superfícies

1. Em **Pontos**, importe um CSV/TXT (P,N,E,Z,D ou P,E,N,Z,D), digite pontos ou exporte-os. Os **Grupos** escolhem
   pontos por código, número ou zona e lhes dão estilo e camada.
   Desmarcar um grupo oculta os pontos dele na planta; **◉** mostra só esse grupo.
2. Em **Terreno → Superfícies**, crie uma superfície a partir dos pontos, dos keypoints de uma nuvem ou de um
   LandXML. Marque a que serve de **terreno** para as estradas (taludes, transversais e volumes).
3. **Edição** corrige a triangulação: virar arestas, excluir triângulos, remover pontos, forçar arestas e aplicar
   linhas de quebra. **Ver** controla as curvas de nível e o que é mostrado.

## Referências e ortofotos

A aba **Referências** tem todas as imagens embaixo do desenho, venham de onde vierem. A lista **No desenho** segue a ordem em
que aparecem: o que está mais acima cobre o que está mais abaixo, e o satélite fica no fim.

- **+ Adicionar…** abre uma imagem (GeoTIFF, JPG ou PNG com coordenadas), um PDF ou um DXF. **Escolher ortofoto…** define a
  ortofoto do projeto: é uma só e serve para arquivos muito grandes.
- Em cada uma: a caixa mostra ou oculta; a barra muda a **opacidade**; **◎** enquadra; **⟳** lê o arquivo de novo; **▲** e
  **▼** trocam a ordem das imagens; **Remover** tira a imagem do projeto, sem excluir o arquivo. **Colocar por 2 pontos** acerta uma imagem sem
  coordenadas.
- **Feitas da nuvem** guarda as ortofotos e as plantas geradas neste projeto: **Adicionar a imagem** coloca-as no desenho. **Excluir…** manda os arquivos para a
  Lixeira do Windows (em uma unidade de rede, exclui de vez) e tira a imagem do desenho.
- **Para o CAD…**, no cartão da ortofoto do projeto, prepara a ortofoto para o Civil 3D e o ZWCAD, que não abrem arquivos BigTIFF. Por
  padrão saem blocos JPEG com um DXF que os coloca no lugar (abra o DXF); também pode sair um só GeoTIFF comprimido.
  Pode escolher uma resolução mais leve ou só a área visível. Fica em `ortofotos_cad`, nas saídas do projeto.
- **Da nuvem…** tira da nuvem uma ortofoto em escala, vista de cima. Escolha a área, a imagem (cor real,
  cinza ou relevo) e o **realce**, que destaca meios-fios, muros, taludes e telhados na própria imagem. Se quiser as linhas
  em vetor, ligue **Desenhar as arestas em linhas** e **Desenhar os edifícios**: saem em um DXF, com cota, em camadas
  separadas. No fim, junte a imagem ao desenho e importe as linhas. Revise-as: vegetação, entulho e veículos também geram
  linhas, e os meios-fios baixos podem escapar nas nuvens de drone. Precisa do solo classificado.
  Na imagem, **Densidade vertical** mostra o que está embaixo dos telhados: quanto mais altura com pontos há em um lugar, mais
  escuro ele fica. Paredes, pilares e postes saem escuros; solo e telhados, claros.
  **Desenhar as paredes** gera também as linhas delas, mesmo embaixo dos telhados. Revise-as: contêineres e caminhões também saem.
  Áreas grandes com pixel fino saem divididas em blocos, mas **Adicionar a imagem** insere todos de uma vez, e o DXF também. Levam
  alguns minutos.
  O **Pixel** vai de 0,2 a 50 cm. Abaixo de 1 cm só compensa em nuvens muito densas e perto do scanner: o Vértice avisa quando o
  pixel é mais fino do que a nuvem.

## Desenho, cotas e parcelas

- **Desenho** é o CAD: polilinhas, círculos, textos, blocos, hachuras, e as ferramentas de modificar (mover, copiar,
  girar, espelhar, offset, trim, extend, fillet, matriz…), com snaps, ortho e rastreamento polar (F3, F8, F10, F11).
  As camadas da Biblioteca dão a cor e o tipo de linha. **Importar DXF…** traz um desenho do ZWCAD ou do AutoCAD.
- **Cotas** mede e cota distâncias, áreas, ângulos, rumos e coordenadas; as cotas saem no DXF da planta.
- **Parcelas**: ＋ Parcela (clique dentro de uma área fechada pelas linhas do CAD), a partir de uma polilinha,
  desmembrar (por linha, por área ou em loteamento) e unir; o **quadro de áreas** sai em CSV.

## Análise

- **Volumes**: escolha a superfície e com o que comparar (outra superfície ou um plano), opcionalmente um polígono, e
  clique em **Calcular volumes**. O mapa de corte e aterro e o **Relatório** (HTML para imprimir em PDF) mostram o
  resultado.
- **Perfis**: desenhe uma linha (ou dê coordenadas, ou um alinhamento) para ver o perfil longitudinal no painel de
  baixo, com transversais e volumes pelas transversais.
  A opção **Fechar as pontas como o Civil 3D** soma ainda meio intervalo além do fim da superfície:
  ligue-a só para comparar com relatórios feitos no Civil 3D.

## Obra

- **Estradas**: diretriz por PIs com raio e clotoide, greide por PIVs, seção tipo com taludes até o terreno,
  transversais, volumes e pontos de locação (CSV e DXF). Um eixo também pode vir de uma polilinha de um DXF.
- **Rotatórias** e **Ligações** ligam estradas (rotatória com ramos; entroncamento em T ou cruzamento com concordância
  dos bordos).
- **Drenagem**: coletores e sarjetas com caixas, bocas de lobo e descarga; a verificação mostra onde a declividade, o
  recobrimento ou a profundidade não cumprem.
- **Ajustes**: acertos de detalhe sobre a obra (cota de um ponto ou perfil de uma linha), que acompanham as alterações
  dos parâmetros.
- Tudo na Obra é salvo sozinho. Na **seção tipo**, o Esc e o ✕ perguntam o que fazer se houver mudanças não aplicadas.

## Saídas

**Saídas ▾** reúne as exportações: a planta em DXF (superfície, curvas, pontos e desenho, para o acabamento no ZWCAD),
os pontos em CSV, o LandXML, o Google Earth (KML) e o relatório. Os arquivos de troca (CSV, TXT, LandXML, KML) saem
sempre com ponto decimal, qualquer que seja o idioma; os nomes das camadas e os códigos dos pontos não são traduzidos.
