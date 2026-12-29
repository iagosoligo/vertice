# Início

O Início é a primeira página do Vértice. Aqui ficam os **projetos** (uma obra com suas nuvens, pontos e superfícies)
e as **nuvens de pontos** já processadas. As abas de cima levam ao resto do programa; as que precisam de um projeto
ficam cinza até você abrir um.

À vista ficam as páginas do dia a dia; as outras estão no menu **Mais**. O alfinete ao lado de cada uma a fixa na barra.

## Criar um projeto

1. Clique em **Novo projeto**.
2. Dê um nome a ele (sem acentos nem espaços: o programa ajusta sozinho) e escolha o **sistema de coordenadas** dos
   pontos, pelo código EPSG (por exemplo 31983 para SIRGAS 2000 / UTM 23S ou 3763 para PT-TM06/ETRS89).
3. Escolha onde criar: na pasta do programa ou em outra pasta, por exemplo no seu drive na nuvem.
4. Marque as nuvens que já quer no projeto (também podem ser adicionadas depois) e clique em **Criar projeto**.

O sistema de coordenadas não converte nada: só diz em que sistema estão os pontos, para o KML, o SIGEF, a imagem de
satélite e os voos.

## Abrir projetos de outra pasta

Se os projetos estão num drive na nuvem ou foram criados em outro computador, use **Abrir projetos de uma pasta…** na
lista de projetos. Escolha a pasta de um projeto ou uma pasta com vários. Nada é copiado nem excluído: o programa só
passa a mostrá-los no Início.

## Processar uma nuvem

1. Clique em **Processar nova nuvem** e escolha o arquivo da nuvem: **LAS**, **LAZ**, **E57**, **PTX**, **PTS**, **PLY**, **PCD** ou texto (**XYZ**, **TXT**, **CSV**).
2. Escolha o **tipo de levantamento** (drone, LiDAR móvel, laser scanner estático...): ele define os valores da
   classificação do solo. As **opções avançadas** só são necessárias em casos difíceis.
   Se você só quer a nuvem para ver e medir, desmarque **Classificar o solo e remover o ruído**: é mais rápido e a
   classificação que o arquivo já tiver continua igual.
3. Clique em **Processar** para começar agora, ou em **Adicionar à fila** para processar quando chegar a vez.

Para várias nuvens de uma vez, use **Escolher vários (fila)**: todas entram na fila com as mesmas opções.

## A fila de processamento

A fila processa uma nuvem de cada vez, sozinha; você pode deixá-la rodando à noite. Enquanto houver trabalho o
computador não entra em suspensão, mas a janela do Vértice precisa ficar aberta.

| Botão | O que faz |
|---|---|
| Pausar | a nuvem que está rodando termina e a seguinte não começa |
| Limpar as concluídas | tira da lista as tarefas terminadas |
| Subir / Descer | muda a ordem das que estão aguardando |
| Tirar da fila | tira uma tarefa que ainda não começou |

## Refinar o solo

No cartão de uma nuvem, **Refinar solo** corrige a classificação existente sem reprocessar: tira do solo o entulho e
a vegetação baixa e devolve a ele o que ficou de fora junto ao chão. Leva minutos. **Restaurar a classificação
original** desfaz o refinamento.

## O idioma

O idioma é escolhido no canto do Início (e também na janela **Sobre o Vértice**). A página abre de novo no idioma
escolhido. Os arquivos que o programa grava para outros programas (CSV, LandXML, KML) usam sempre o ponto decimal,
qualquer que seja o idioma.
