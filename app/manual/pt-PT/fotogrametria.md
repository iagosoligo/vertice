# Fotogrametria

O separador Fotogrametria trata as fotos de drone: pontos de apoio, processamento com o OpenDroneMap (gratuito) ou o
Agisoft Metashape Professional, e os resultados (nuvem, ortomosaico, MDS/MDT). É um módulo à escolha (⚙ → Módulos).
O planeamento de voos passou para o separador Voos; o planeador antigo deste projeto continua acessível.

## Voo

Um voo é uma pasta de fotos de drone. As fotos ficam onde estão; o programa só lê a posição e a câmara de cada uma. O
mapa mostra o centro de cada foto: clique numa para a ver e, se estiver tremida ou fora da zona, excluí-la do
processamento.

## Pontos de apoio

Os alvos medidos no campo entram como pontos do projeto (ou por **Importar CSV dos alvos…**). Junte-os ao voo como
**apoio** (vão para o ajuste) ou **verificação** (ficam de fora e medem a precisão no fim). Recomenda-se pelo menos 5
de apoio, espalhados pela área e não em linha.

**Marcar nas fotos:** clique no centro do alvo; o programa procura o cruzamento do xadrez até 3 px à volta.

| Tecla | O que faz |
|---|---|
| Shift+clique | marca sem afinar |
| F | afina outra vez |
| ← → | foto anterior / seguinte |
| L | lupa |
| Delete | tira a marca |

O ideal são 3 a 5 fotos marcadas por ponto.

Ao apagar um voo escolhe-se entre **Apagar tudo** e **Apagar e deixar a pasta** (a pasta de trabalho do ODM); Cancelar não faz nada.

## Processar

Escolha o motor e o perfil de qualidade. Para o ODM, indique o `run.bat` da pasta onde foi instalado; para o
Metashape, o `metashape.exe`. Os campos vazios usam o valor habitual. Com obturador eletrónico em andamento, ligue a
correção do *rolling shutter*. O processamento corre em fundo e pode ser cancelado.

## Resultados

**Trazer para o projeto** junta a nuvem (que segue para o processamento normal: solo, COPC) e o MDS/MDT. O
**Ortomosaico** gera-se em GeoTIFF único (para SIG) ou em folhas JPEG com DXF (para o ZWCAD e o Civil 3D). **Ajuste**
mostra os erros nos pontos de apoio e de verificação; **Precisão (cotas no MDS)** compara-os com o MDS e a nuvem.
**Limpar pasta de trabalho** apaga os intermédios (dezenas de GB) e deixa os resultados.
