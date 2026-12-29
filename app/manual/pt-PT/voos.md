# Planeador de Voos

O Planeador de Voos organiza planos de voo de drone por blocos: importa os pedidos do cliente, desenha-se o eixo ou a
área de cada voo sobre o satélite e o Vértice arruma tudo em pastas, com os KML para o FlightHub 2, a lista de
autorizações por concelho e o plano de voo de cada missão. Não depende dos projetos do Vértice: cada projeto de voos
é uma pasta à escolha (pode estar na NAS), com o ficheiro `vertice_voos.json`.

## Começar

**Novo projeto…** pede o nome, o código do cliente (entra no nome de cada voo) e a pasta onde o criar. Nas definições
do projeto escolhem-se o **País** (zonas UAS e limites), os metros de corredor por lado e o comprimento máximo de um voo.
**Guardar** (Ctrl+S) atualiza as pastas, os KML e os CSV; se outra pessoa guardou entretanto, nada é guardado e pede-se
para reabrir o projeto.

## Preparação

1. Crie um **bloco** (por exemplo "Braga"): fica com a pasta `01 - Braga`.
2. **Importar pedidos…** lê os KML, KMZ, SHP, GeoJSON ou GeoPackage do cliente. Os pedidos ficam a vermelho e passam a
   verde quando um voo os cobre.
3. Desenhe os voos:

| Ferramenta | O que faz |
|---|---|
| ✎ Novo voo (D) | eixo de um corredor; Enter, duplo clique ou botão direito termina |
| ⬠ Polígono (P) | área de um voo; fecha-se no 1.º vértice |
| ▭ Retângulo (R) | dois cliques num lado e um terceiro para a largura |
| ✂ Dividir (X) | divide o voo selecionado por uma reta |
| ✓ Linha executada | desenhada por cima do que já voou, marca esses voos como voados |

Os vértices arrastam-se; um ponto branco a meio de um troço cria um vértice; o botão direito tira-o. Com **Encaixe**
ligado o cursor prende-se aos vértices e lados dos voos vizinhos (Alt desliga). Ctrl+Z desfaz.

**Delete** apaga o voo escolhido (ou o vértice, se houver um escolhido). Apagar um voo ou um bloco não pergunta: aparece um
aviso com **Desfazer**, e as pastas no disco só mudam ao guardar.

Cada voo mostra os concelhos (ou municípios) por onde passa, as zonas UAS que o corredor toca, as linhas elétricas do
OSM a menos de 100 m e a tabela das coordenadas dos vértices. **Voos de um ficheiro…** e **Voos do CAD do projeto
ligado…** criam voos a partir de linhas e polígonos já desenhados.

## Partir um voo

**✂ Partir…** divide um voo em partes, por minutos por voo ou por número de partes (por exemplo uma por bateria). Os
minutos não contam a ida e volta desde a descolagem. O voo original fica igual; cada parte fica numa subpasta, com o
seu plano de voo. Se o voo mudar, as partes ficam desatualizadas: parta-o de novo.

## Plano de voo

No sub-separador **Plano de voo** escolhe-se o voo e os mesmos campos da Fotogrametria: drone, GSD ou altura,
sobreposições, velocidade, fotos paradas ou em andamento, seguir o terreno (com um projeto do Vértice ligado) e para
onde exportar (DJI Fly, Pilot 2, Litchi). **H Descolagem** e **▲ Ponto de apoio** colocam-se no mapa; **Sugerir
distribuição** espalha os pontos de apoio. **Exportar** guarda o KMZ (ou o CSV do Litchi), o KML, o DXF e os pontos de
apoio na pasta do voo.

## Zonas, limites e relatório

Os **Dados de base** mostram a CAOP (Portugal) ou a malha municipal do IBGE (Brasil), as zonas geográficas UAS do país
(**Atualizar** ou **Usar um ficheiro JSON ED-269 ou ED-318**) e as linhas elétricas do OSM do projeto. As zonas são uma
referência: confirme sempre as zonas e os NOTAM na fonte oficial antes de voar. No painel do bloco, **Relatório…** faz o
relatório do planeamento (HTML e PDF) na pasta do bloco.
