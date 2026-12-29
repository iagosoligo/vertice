# Registro

A aba Registro junta e georreferencia nuvens (sobretudo leituras SLAM) e corrige a deriva de uma leitura pelos
pontos da estação. Só funciona com um projeto aberto. Os arquivos das nuvens não mudam enquanto se trabalha: cada
nuvem tem uma matriz salva em `registo.json` e o 3D a mostra já transformada.

## Grupos

As nuvens se organizam numa árvore de grupos, como os *clusters* de outros programas. **▣ Agrupar as ligadas** junta
as nuvens visíveis num grupo novo; também se arrastam nuvens e grupos para dentro de um grupo. Registra-se de baixo
para cima: primeiro os blocos de leituras, depois o grupo que os junta e, por fim, o georreferenciamento. A **âncora**
(⚓) fica fixa nos métodos internos.

**Desfazer** e **Refazer** ficam em cima (Ctrl+Z e Ctrl+Y); na Trajetória valem para os pontos dela. A marcação começa desligada: a
tecla P liga.

## Registrar um grupo

Escolha o método e clique em **Registrar**. Só mexe o que está dentro do grupo.

| Método | O que faz |
|---|---|
| Aproximado | procura sozinho a posição de cada peça (rumo e translação) e refina por ICP; ⚠ abaixo de 1,15 de confiança |
| Nuvem a nuvem | mede por ICP os pares que se sobrepõem e ajusta todas as peças ao mesmo tempo |
| Pontos em comum | o mesmo ponto marcado em duas peças; ajuste em bloco |
| Georreferenciar | pelos pontos de controle (GNSS, estação total); "usar" desligado = só validação |

O resultado mostra o σ0, o pior par, o pior ponto, a validação e os avisos. Uma observação que nada mais confere
aparece como **sem controle**. Registrado, o grupo fica travado; **↶ Voltar a antes deste registro** restaura tudo.
**Salvar** cria nuvens novas na posição atual (as originais ficam como estão).

## Dividir em trechos

Uma leitura SLAM deriva ao longo do percurso. **✂ Dividir em trechos…** divide-a pela ordem do percurso (GpsTime);
cada trecho vira uma peça, presa aos vizinhos por juntas que a deixam dobrar.

## Trajetória

Corrige a deriva de uma leitura SLAM só pelos pontos da estação: escolher a leitura → **Preparar** → importar os
pontos da estação (CSV) → **＋ Marcar alvo** → **Calcular** → **Aplicar**. Cada alvo é de apoio ou de verificação (os
de verificação dão o EMQ honesto).

- **Pelo espaço** (padrão): para o SLAM que fechou o percurso; o mesmo local leva sempre a mesma correção.
- **Pelo tempo:** para o SLAM que não fechou o percurso; cada ponto é corrigido pelo instante em que foi visto.

A nuvem corrigida é salva ao lado da original, com um relatório.
