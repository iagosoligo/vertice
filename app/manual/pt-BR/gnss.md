# GNSS

A aba GNSS faz o pós-processamento de levantamentos GNSS estáticos: lê os RINEX da base, baixa as estações de
referência (RBMC no Brasil, ReNEP em Portugal) e calcula a posição da base por triangulação ou por PPP. Os dados ficam
no projeto, na pasta `gnss`; os RINEX originais nunca mudam. Os tempos estão sempre em tempo GPS.

## Antes de começar

O GNSS precisa de algumas ferramentas e listas (RTKLIB, antenas, estações, geoide). O instalador já traz quase tudo; o que
faltar é baixado sozinho na primeira vez que você abre esta aba, com internet (cerca de 60 MB). Uma faixa mostra o andamento;
se falhar, clique em **Tentar de novo**. A aba é um módulo opcional (⚙ → Módulos → GNSS).

## Importar uma sessão

**Importar RINEX…** aceita RINEX 2.11 e 3.x, também comprimidos (`.gz`, `.zip`) e Hatanaka (`.crx`). O painel mostra o
marcador, o receptor, a antena e a altura (que pode ser corrigida), a posição aproximada, o início, o fim, a duração, o
intervalo e os sistemas. Sem posição aproximada no cabeçalho não há mapa nem estações sugeridas.

## Estações de referência

O mapa mostra a sessão (●) e as estações mais próximas (▲ RBMC em verde, ReNEP em azul). Ao importar, as três mais
próximas, até 500 km, ficam marcadas; clique numa estação, no mapa ou na lista, para marcá-la ou desmarcá-la. Não se
misturam RBMC e ReNEP, nem estações do continente e das ilhas, na mesma base.

**Baixar** traz, para a janela da sessão (com 10 minutos de folga), os RINEX das estações marcadas, as efemérides
transmitidas do IGS e o ANTEX. Ficam num cache compartilhado pelos projetos; cada arquivo mostra ✓ ou ✗ com o motivo.

## Verificação

**Verificar** calcula a posição simples (só GPS) ao longo da sessão e mostra se a antena ficou **parada** ✓ ou se
**se moveu** ⚠, com um gráfico do afastamento horizontal e da altura, os períodos parados, as falhas nos dados e os
satélites. Também é feita automaticamente ao processar. Uma sessão em que a antena se moveu não é calculada inteira
como estática (daria erros de metros): clique em **Usar** num período parado, ou marque **Calcular mesmo assim** nas
opções.

## Opções de processamento

Por padrão tudo fica em **Automático**, que é o recomendado:

- só GPS (outras constelações estragam os vetores longos com alguns receptores);
- vetores com menos de 10 km: ionosfera do broadcast (Klobuchar) e troposfera de Saastamoinen; os mais longos:
  ionosfera e atraso zenital estimados;
- ambiguidades fix-and-hold com ratio 3; máscara de 15° (10° no PPP); intervalo de 30 s em sessões de 1 h ou mais.

Em **Opções de processamento** você pode mudar as constelações, a janela de cálculo (tempo GPS), a máscara, o
intervalo, a ionosfera, a troposfera, as ambiguidades e o ratio, e a forma como a altura foi medida (vertical ao ARP,
vertical ao centro de fase, ou inclinada até a borda com o raio da antena). Se a antena não estiver no ANTEX, informe o
centro de fase acima do ARP. As opções ficam salvas na sessão e aparecem no resultado e no relatório; **Restaurar o
automático** volta ao padrão.

## Satélites × tempo

Cada sessão mostra um gráfico com uma linha por satélite ao longo do tempo: a cor é o sinal (verde ≥ 40, laranja
30–40, vermelho < 30 dB-Hz), os traços brancos são perdas de ciclo e as linhas azuis a janela de cálculo. **Arraste** em
uma linha para cortar esse satélite nesse período, **clique no nome** para tirá-lo todo e **clique em um corte** para
desfazê-lo. Os cortes ficam nas opções da sessão e são aplicados a uma cópia do RINEX ao processar de novo (a base, o PPP
ou o rover; no rover também os cortes da base); o arquivo original não muda. Só para RINEX 3.

## Coordenada conhecida da base

Se você já tem a coordenada do marco (monografia, IBGE-PPP, trabalho anterior), digite o E, o N e a altura em **Coordenada
conhecida** e clique em **Fixar a base**. Não precisa de triangulação nem de PPP: os rovers e os RTK passam a ser calculados a
partir dela, e as efemérides são baixadas sozinhas. O E e o N são no sistema indicado; a altura pode ser a elipsoidal ou a
altitude do geoide. Se houver triangulação ou PPP, mostra a diferença, para pegar enganos. Em **Ajustar em rede…**, uma base
assim fica fixa e as outras se ajustam a ela. **Deixar de fixar** volta ao cálculo automático.

## Processar a base

| Botão | O que faz |
|---|---|
| Processar a base | um vetor do RTKLIB por estação marcada, as épocas pelo VEMOS (RBMC) e o ajuste MMQ |
| PPP | PPP estático com as órbitas e relógios do IGS; só GPS, precisa de 4 h ou mais |
| Relatório… | relatório HTML do processamento (abre no navegador e se imprime em PDF) |
| IBGE-PPP… | abre a página do IBGE-PPP e mostra o RINEX no Explorador (Brasil) |

O resultado traz σ₀, o teste χ², os resíduos de cada estação e a coordenada final com as precisões. Uma estação que
**puxa mal** aparece destacada: desmarque-a e processe de novo. Com duas estações não dá para saber qual está errada;
com uma, não há redundância.

A **posição usada no campo** (E, N e h elipsoidal) serve para comparar antes e depois; vazia, usa-se a do cabeçalho do
RINEX. Com triangulação e PPP feitos, o painel mostra também a diferença **Triangulação − PPP**.

No Brasil, o PPP é **corrigido pelas RBMC vizinhas**: calcula-se o PPP das estações marcadas (ou das 3 mais próximas) com o
dia inteiro e desconta-se, em planta, a diferença para as coordenadas oficiais. Sem isso fica um desvio de alguns
centímetros, do modelo de velocidades. Baixa um arquivo por estação; desliga-se nas opções de processamento.

**Ajustar em rede…** (na lista, com duas ou mais bases processadas) liga as bases que gravaram ao mesmo tempo com vetores
curtos e ajusta tudo junto. As bases ficam coerentes entre si; a posição absoluta melhora pouco. Nada muda até **Aceitar as
coordenadas da rede**, e **Voltar às coordenadas de antes** desfaz. Se avisar que os vetores não batem, revise primeiro as
triangulações: a rede espalharia o erro de uma pelas outras.
Se você ocupou o **mesmo marco em dias diferentes**, marque-o: a rede junta as ocupações em um só ponto e mostra quanto
diferiam (uma altura de antena mal digitada aparece aqui). O mapa mostra os vetores e **Relatório…** abre o ajuste pronto
para imprimir.

**Processar todas as bases** (na lista, com duas ou mais) faz a triangulação de cada uma, baixando o que falta.
Quando uma estação puxa mal, **Tirar … e processar de novo** diz quanto a base mudou sem ela.

**Satélites suspeitos** aparece quando os vetores discordam ou não fixam e há satélites com dados ruins. **Experimentar
sem eles** calcula de novo sem gravar e compara; só se recomenda aplicar se os vetores passarem a concordar bem melhor,
porque cortar satélites também pode piorar. Precisa de duas estações ou mais.

O **Controle por partes**, abaixo de cada resultado, calcula a mesma sessão em 2 ou 3 pedaços e mostra quanto cada um
se afasta do resultado inteiro. Diferenças grandes indicam que a coordenada depende da hora em que se mediu. Não detecta
erros iguais em todas as partes, como uma altura de antena errada. Precisa de 40 min na triangulação e de 2 h no PPP.

A **Comparação** reúne o PPP, a triangulação e o **IBGE-PPP**: digite o E, N e h do relatório do IBGE para ver as
diferenças (também vão para o relatório).

## Pontos do rover

Depois de processar a base, importe os RINEX do rover (pode escolher vários de uma vez). Um arquivo que caiba na
janela de uma base (até 50 km e com no máximo metade da duração) entra direto como **rover** dessa base e aparece
abaixo dela na lista; o **Papel** de cada sessão é alterado no painel (Base ou Rover, e qual a base).

- **Processar o rover** (ou **Processar todos** na base) calcula um vetor do RTKLIB da base, fixa, para o ponto, na
  janela em que os dois gravaram, com as opções de processamento do rover e as alturas de antena de cada um.
- A solução de fase é confirmada pela do **código diferencial (DGPS)**. Se as duas não batem (mais de 3 m em
  planimetria ou 6 m em altura), o ponto fica com a solução DGPS, marcada em vermelho e com precisão de metros.
  Acontece com ambiguidades mal fixadas ou com o rover embaixo de árvores: o painel mostra o sinal L1 do rover e da
  base e avisa quando o do rover está muito abaixo.
- Na base, **Coordenada da base para os rovers** escolhe qual coordenada da base é usada: triangulação, PPP do
  Vértice ou IBGE-PPP digitado à mão (no Automático: a conhecida, senão IBGE-PPP, triangulação ou PPP). Mudar a escolha muda
  na hora todos os pontos, sem processar de novo.
- A tabela **Pontos (rovers)** da base mostra a base e os pontos, com a solução, E/N/h e σ; o **Relatório** da base
  traz a seção dos pontos.

A verificação de um rover só avisa (não impede o cálculo): ocupações curtas e com sinal fraco fazem a posição
simples parecer movimento.

## Pontos RTK e saídas

**Importar RTK…** lê o CSV da coletora (com cabeçalho: Nome, Latitude/Longitude ou Norte/Este, Altitude, Solução,
HRMS/VRMS e a base de cada ponto) ou um CSV simples (nome, N, E, h). Os pontos são agrupados pela base usada no campo;
cada grupo é ligado automaticamente à base processada a menos de 50 m (ou escolhe-se manualmente). Cada ponto é deslocado
pelo **Δ = base corrigida − base usada no RTK** (E, N e altura elipsoidal); se a base corrigida mudar (por exemplo ao
digitar o IBGE-PPP), os pontos acompanham. Em um CSV sem a base, digite E, N e h da base usada no campo. Um grupo medido
a partir de uma estação da rede, sem base processada perto, fica **sem translação**. O **Relatório** mostra o Δ e cada
ponto antes e depois.

**Altitudes:** ao lado da altura elipsoidal aparece a altitude pelo geoide oficial: hgeoHNOR2025 do IBGE no Brasil
(ou o hgeoHNOR2020, para refazer trabalhos antigos) e GeodPT08 em Portugal continental. O CSV leva as duas; no TXT e nos
pontos do projeto escolhe-se qual vai no Z. Para o SIGEF é sempre a altura elipsoidal.

**Pontos finais** junta as bases, os rovers e os pontos RTK, com o método do SIGEF (PG1 estático, PG8 DGPS, PG6 RTK,
PG9 PPP) e as precisões:
- **Exportar CSV / TXT** (em `gnss/saidas/` do projeto, com ponto decimal);
- **Enviar para os pontos do projeto**: entram como uma importação "GNSS"; enviar de novo substitui;
- **Enviar para o SIGEF**: os σ e o método de cada ponto; os vértices criados sobre esses pontos ficam com eles
  (recarregue a aba SIGEF se estiver aberta).

## Referenciais

- **RBMC:** resultado em SIRGAS2000, época 2000,4 (as estações e a base passam pela época da sessão com o VEMOS).
- **ReNEP:** ETRS89 (PT-TM06) no continente; ITRF93/PTRA08 na Madeira e nos Açores.
- **PPP:** SIRGAS2000 no Brasil e ETRS89 em Portugal continental. Os produtos finais do IGS saem meses depois; até lá
  usam-se os rápidos (diferença de milímetros). Quando as finais saem, o Vértice avisa na sessão, com um botão para calcular de novo.
