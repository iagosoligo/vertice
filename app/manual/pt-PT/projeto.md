# Projeto

A página Projeto reúne o que pertence a um projeto: as nuvens de pontos, a base de pontos, os grupos, a verificação
dos pontos e a exportação para o Google Earth. Abre-se pelo Início (abrir um projeto) ou pelo separador Projeto.

## Geral

O botão amarelo é o próximo passo: importar pontos, abrir no visualizador (há nuvem) ou abrir no Gabinete (há pontos).

- **Nuvens de pontos:** a lista das nuvens do projeto, com a origem dos pontos de cada uma. **Acrescentar** junta uma
  nuvem já processada; "Tirar do projeto" não apaga a nuvem. **Levar nuvens para a pasta do projeto** move os ficheiros
  de `dados\` para a pasta `nuvens` do projeto (com as correções e o afinamento de cada uma).
- **Sistema de coordenadas:** diz em que sistema estão os pontos (não converte nada). Sem sistema indicado, o programa
  usa PT-TM06 (EPSG 3763) e avisa.
- **Superfície e saídas:** abre a superfície no Gabinete e mostra a pasta das saídas. "Dentro do projeto" volta a pôr
  as saídas na subpasta `saidas`; "Juntar tudo aqui…" traz para a pasta do projeto o que estiver noutros sítios.
- **Tirar da lista** esconde o projeto neste computador sem apagar nada. **Apagar projeto** move a pasta para
  `projetos\_apagados`, de onde se pode recuperar; as nuvens não são apagadas.

## Pontos

Uma só base de pontos: os pickados no Visualizador e os de campo importados (GNSS, estação total…), em CSV com as
colunas P, E, N, Z, D (ou P, N, E, Z, D). Os números repetidos renumeram-se ou ignoram-se, à escolha. A lista
procura por número, descrição, `PA*` ou intervalos (`1001-1010`), e os selecionados editam-se, exportam-se ou criam
um grupo. A origem de cada ponto fica num campo próprio, separado da descrição.

## Grupos

Conjuntos dinâmicos definidos por condições (código, origem, números…): um ponto novo que as cumpra entra sozinho no
grupo. Servem para criar a superfície só com alguns pontos, selecionar no Visualizador, exportar CSV e forçar um
estilo na planta. Na planta, o grupo mais acima ganha.

## Verificação

**Verificar agora** procura problemas na base (por exemplo cotas suspeitas ou pontos coincidentes). Cada problema pode virar um grupo, para o ver no Visualizador ou corrigir de uma vez.

## Google Earth

**Exportar KML** guarda na pasta das saídas os pontos, o desenho do Gabinete, as parcelas do SIGEF, os eixos dos perfis e as curvas de nível, colados ao terreno do
Google Earth. Precisa do sistema de coordenadas do projeto.

## Configurações (⚙)

O ⚙ na barra de cima guarda os perfis dos relatórios (profissional, empresa, logotipo, código de credenciado do
SIGEF) e escolhe os módulos que aparecem (SIGEF, Layout, Fotogrametria, Voos…). O perfil ativo é o que vale nos
relatórios até se escolher outro.
