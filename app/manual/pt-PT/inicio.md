# Início

O Início é a primeira página do Vértice. Aqui ficam os **projetos** (uma obra com as suas nuvens, pontos e superfícies)
e as **nuvens de pontos** já processadas. Os separadores de cima levam ao resto do programa; os que precisam de um
projeto ficam cinzentos até abrir um.

À vista ficam as páginas de todos os dias; as outras estão no menu **Mais**. O alfinete ao lado de cada uma fixa-a na
barra.

## Criar um projeto

1. Carregue em **Novo projeto**.
2. Dê-lhe um nome (sem acentos nem espaços: o programa ajusta-o sozinho) e escolha o **sistema de coordenadas** dos
   pontos, com o código EPSG (por exemplo 3763 para o PT-TM06/ETRS89 ou 31983 para o SIRGAS 2000 / UTM 23S).
3. Escolha onde o criar: na pasta do programa ou noutra pasta, por exemplo na sua drive em nuvem.
4. Marque as nuvens que já quer no projeto (também se juntam depois) e carregue em **Criar projeto**.

O sistema de coordenadas não converte nada: só diz em que sistema estão os pontos, para o KML, o SIGEF, a imagem de
satélite e os voos.

## Abrir projetos de outra pasta

Se os projetos estão numa drive em nuvem ou foram criados noutro computador, use **Abrir projetos de uma pasta…** na
lista dos projetos. Escolha a pasta de um projeto ou uma pasta com vários. Nada é copiado nem apagado: o programa só
passa a mostrá-los no Início.

## Processar uma nuvem

1. Carregue em **Processar nova nuvem** e escolha o arquivo da nuvem: **LAS**, **LAZ**, **E57**, **PTX**, **PTS**, **PLY**, **PCD** ou texto (**XYZ**, **TXT**, **CSV**).
2. Escolha o **tipo de levantamento** (drone, LiDAR móvel, laser scanner fixo...): define os valores da classificação
   do solo. As **opções avançadas** só são precisas em casos difíceis.
   Se só quiser a nuvem para ver e medir, desligue **Classificar o solo e tirar o ruído**: é mais rápido e a
   classificação que o arquivo já tiver fica igual.
3. Carregue em **Processar** para começar já, ou em **Acrescentar à fila** para a processar quando chegar a vez.

Para várias nuvens de uma vez, use **Escolher vários (fila)**: ficam todas na fila com as mesmas opções.

## A fila de processamento

A fila processa uma nuvem de cada vez, sozinha; pode deixá-la a trabalhar de noite. Enquanto houver trabalho o
computador não suspende, mas a janela do Vértice tem de ficar aberta.

| Botão | O que faz |
|---|---|
| Pausar | a nuvem que está a correr acaba e a seguinte não começa |
| Limpar as feitas | tira da lista as tarefas acabadas |
| Subir / Descer | muda a ordem das que estão à espera |
| Tirar da fila | tira uma tarefa que ainda não começou |

## Afinar o solo

No cartão de uma nuvem, **Afinar solo** corrige a classificação que já existe sem voltar a processar: tira do solo o
entulho e a vegetação baixa e devolve-lhe o que ficou de fora junto ao chão. Leva minutos. **Repor a classificação
original** desfaz o afinamento.

## O idioma

O idioma escolhe-se no canto do Início (e também na janela **Sobre o Vértice**). A página volta a abrir logo no idioma
escolhido. Os ficheiros que o programa guarda para outros programas (CSV, LandXML, KML) usam sempre o ponto decimal,
seja qual for o idioma.
