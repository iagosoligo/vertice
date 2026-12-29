# Planejador de Voos

O Planejador de Voos organiza planos de voo de drone por blocos: importa os pedidos do cliente, desenha-se o eixo ou a
área de cada voo sobre o satélite e o Vértice organiza tudo em pastas, com os KML para o FlightHub 2, a lista de
autorizações por município (em Portugal) e o plano de voo de cada missão. Não depende dos projetos do Vértice: cada
projeto de voos é uma pasta à sua escolha (pode estar no NAS), com o arquivo `vertice_voos.json`.

## Começar

**Novo projeto…** pede o nome, o código do cliente (entra no nome de cada voo) e a pasta onde criá-lo. Nas definições
do projeto escolhem-se o **País** (zonas UAS e limites), os metros de corredor por lado e o comprimento máximo de um
voo. **Salvar** (Ctrl+S) atualiza as pastas, os KML e os CSV; se outra pessoa salvou nesse meio-tempo, nada é salvo e
pede-se para reabrir o projeto.

## Preparação

1. Crie um **bloco** (por exemplo "Braga"): ele fica com a pasta `01 - Braga`.
2. **Importar pedidos…** lê os KML, KMZ, SHP, GeoJSON ou GeoPackage do cliente. Os pedidos ficam em vermelho e passam a
   verde quando um voo os cobre.
3. Desenhe os voos:

| Ferramenta | O que faz |
|---|---|
| ✎ Novo voo (D) | eixo de um corredor; Enter, duplo clique ou botão direito termina |
| ⬠ Polígono (P) | área de um voo; fecha no 1.º vértice |
| ▭ Retângulo (R) | dois cliques num lado e um terceiro para a largura |
| ✂ Dividir (X) | divide o voo selecionado por uma reta |
| ✓ Linha executada | desenhada por cima do que já voou, marca esses voos como voados |

Os vértices podem ser arrastados; um ponto branco no meio de um trecho cria um vértice; o botão direito o retira. Com
**Encaixe** ligado o cursor se prende aos vértices e lados dos voos vizinhos (Alt desliga). Ctrl+Z desfaz.

**Delete** exclui o voo escolhido (ou o vértice, se houver um escolhido). Excluir um voo ou um bloco não pergunta: aparece um
aviso com **Desfazer**, e as pastas no disco só mudam ao salvar.

Cada voo mostra os municípios por onde passa, as zonas UAS que o corredor toca, as linhas elétricas do OSM a menos de
100 m e a tabela das coordenadas dos vértices. **Voos de um arquivo…** e **Voos do CAD do projeto vinculado…** criam
voos a partir de linhas e polígonos já desenhados.

## Dividir um voo

**✂ Partir…** divide um voo em partes, por minutos por voo ou por número de partes (por exemplo uma por bateria). Os
minutos não contam a ida e volta desde a decolagem. O voo original fica igual; cada parte fica numa subpasta, com o
seu plano de voo. Se o voo mudar, as partes ficam desatualizadas: divida-o de novo.

## Plano de voo

Na subaba **Plano de voo** escolhe-se o voo e os mesmos campos da Fotogrametria: drone, GSD ou altura, sobreposições,
velocidade, fotos paradas ou em andamento, seguir o terreno (com um projeto do Vértice vinculado) e para onde exportar
(DJI Fly, Pilot 2, Litchi). **H Decolagem** e **▲ Ponto de apoio** são colocados no mapa; **Sugerir distribuição**
espalha os pontos de apoio. **Exportar** salva o KMZ (ou o CSV do Litchi), o KML, o DXF e os pontos de apoio na pasta
do voo.

## Zonas, limites e relatório

Os **Dados de base** mostram a malha municipal do IBGE (Brasil) ou a CAOP (Portugal), as zonas geográficas UAS do país
(**Atualizar** ou **Usar um arquivo JSON ED-269 ou ED-318 que já tenha**) e as linhas elétricas do OSM do projeto. No
Brasil, os espaços aéreos do DECEA e as FRZ são uma referência: a autorização é sempre no SARPAS. Confirme sempre as
zonas e os NOTAM na fonte oficial antes de voar. No painel do bloco, **Relatório…** gera o relatório do planejamento
(HTML e PDF) na pasta do bloco.
