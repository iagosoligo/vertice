# Projeto

A página Projeto reúne o que pertence a um projeto: as nuvens de pontos, a base de pontos, os grupos, a verificação
dos pontos e a exportação para o Google Earth. Abre-se pelo Início (abrir um projeto) ou pela aba Projeto.

## Geral

O botão amarelo é o próximo passo: importar pontos, abrir no visualizador (há nuvem) ou abrir no Escritório (há pontos).

- **Nuvens de pontos:** a lista das nuvens do projeto, com a origem dos pontos de cada uma. **Acrescentar** adiciona
  uma nuvem já processada; "Tirar do projeto" não exclui a nuvem. **Levar nuvens para a pasta do projeto** move os
  arquivos de `dados\` para a pasta `nuvens` do projeto (com as correções e o refinamento de cada uma).
- **Sistema de coordenadas:** diz em que sistema estão os pontos (não converte nada). Sem sistema indicado, o programa
  usa PT-TM06 (EPSG 3763) e avisa. No Brasil, escolha o SIRGAS 2000 / UTM do fuso do levantamento.
- **Superfície e saídas:** abre a superfície no Escritório e mostra a pasta das saídas. "Dentro do projeto" volta a
  colocar as saídas na subpasta `saidas`; "Juntar tudo aqui…" traz para a pasta do projeto o que estiver em outros lugares.
- **Tirar da lista** esconde o projeto neste computador sem excluir nada. **Excluir projeto** move a pasta para
  `projetos\_apagados`, de onde pode ser recuperada; as nuvens não são excluídas.

## Pontos

Uma só base de pontos: os marcados no Visualizador e os de campo importados (GNSS, estação total…), em CSV com as
colunas P, E, N, Z, D (ou P, N, E, Z, D). Os números repetidos são renumerados ou ignorados, à escolha. A lista
busca por número, descrição, `PA*` ou intervalos (`1001-1010`), e os selecionados podem ser editados, exportados ou
virar um grupo. A origem de cada ponto fica num campo próprio, separado da descrição.

## Grupos

Conjuntos dinâmicos definidos por condições (código, origem, números…): um ponto novo que as cumpra entra sozinho no
grupo. Servem para criar a superfície só com alguns pontos, selecionar no Visualizador, exportar CSV e forçar um
estilo na planta. Na planta, o grupo mais acima vence.

## Verificação

**Verificar agora** procura problemas na base (por exemplo cotas suspeitas ou pontos coincidentes). Cada problema pode virar um grupo, para vê-lo no Visualizador ou corrigir de uma vez.

## Google Earth

**Exportar KML** salva na pasta das saídas os pontos, o desenho do Escritório, as parcelas do SIGEF, os eixos dos perfis e as curvas de nível, colados ao terreno do
Google Earth. Precisa do sistema de coordenadas do projeto.

## Configurações (⚙)

O ⚙ na barra de cima guarda os perfis dos relatórios (profissional, empresa, logotipo, código de credenciado do
SIGEF) e escolhe os módulos que aparecem (SIGEF, Layout, Fotogrametria, Voos…). O perfil ativo é o que vale nos
relatórios até se escolher outro.
