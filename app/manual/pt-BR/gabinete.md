# Escritório

O Escritório é a página de trabalho de um projeto: pontos, superfícies, desenho CAD, cotas, parcelas, volumes, perfis
e a obra (estradas, rotatórias, ligações, drenagem e ajustes). Abre-se na aba **Escritório**, com um projeto escolhido
no Início. Tudo o que você faz é salvo sozinho no projeto, e **Ctrl+Z** / **Ctrl+Y** desfazem e refazem.

## Como está organizado

- **Abas em cima**: Pontos · Terreno · Desenho · Cotas · Parcelas · Análise · Obra · Vista. Cada uma mostra as suas
  ferramentas numa faixa acima do desenho e abre o seu painel à direita. **Coluna** passa as ferramentas para a
  esquerda, como nas versões antigas.
- **Objetos** (à esquerda, Ctrl+Shift+O): a árvore do projeto — pontos e grupos, superfícies, camadas do CAD, parcelas,
  cotas, perfis e obra. O olho mostra ou oculta; um clique abre o objeto; duplo clique o aproxima.
- **Propriedades e Camadas** (à direita): o que está selecionado (linha, texto, bloco, parcela, cota, ponto ou objeto
  da obra), com os valores para editar; embaixo, as camadas do desenho.
- **Linha de comando** (embaixo do desenho): digite um comando (L, M, CO, O, TR, DI, PARCELA…; **?** mostra a lista)
  ou um ponto (`E,N`, `@dE,dN` ou `@dist<azimute`). Os atalhos de teclado funcionam em qualquer aba.

## Pontos e superfícies

1. Em **Pontos**, importe um CSV/TXT (P,N,E,Z,D ou P,E,N,Z,D), digite pontos ou exporte-os. Os **Grupos** escolhem
   pontos por código, número ou zona e lhes dão estilo e camada.
2. Em **Terreno → Superfícies**, crie uma superfície a partir dos pontos, dos keypoints de uma nuvem ou de um
   LandXML. Marque a que serve de **terreno** para as estradas (taludes, transversais e volumes).
3. **Edição** corrige a triangulação: virar arestas, excluir triângulos, remover pontos, forçar arestas e aplicar
   linhas de quebra. **Ver** controla as curvas de nível, a ortofoto e o que é mostrado.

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

## Saídas

**Saídas ▾** reúne as exportações: a planta em DXF (superfície, curvas, pontos e desenho, para o acabamento no ZWCAD),
os pontos em CSV, o LandXML, o Google Earth (KML) e o relatório. Os arquivos de troca (CSV, TXT, LandXML, KML) saem
sempre com ponto decimal, qualquer que seja o idioma; os nomes das camadas e os códigos dos pontos não são traduzidos.
