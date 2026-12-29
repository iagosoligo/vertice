# Redes

A aba Redes faz o ajuste de poligonais e redes de estação total por mínimos quadrados: planimetria em 2D e cotas por
desníveis trigonométricos. Cada projeto pode ter várias redes (blocos); os dados ficam na pasta `redes` do projeto.
A aba é um módulo opcional (⚙ → Módulos → Redes).

## Criar uma rede

**Nova rede** cria uma rede vazia, para digitar as observações à mão. Também se pode começar por:

| Botão | O que lê |
|---|---|
| Importar caderneta (.fbk)… | a caderneta do Civil 3D: pontos conhecidos, estações e leituras |
| Observações (CSV/TXT) | as observações exportadas pela estação total; as colunas são confirmadas num quadro |

As leituras também podem ser coladas da planilha na caderneta (ponto, Hz, zenital, distância, hp, separados por
tabulação). Os pontos conhecidos podem vir dos pontos do projeto ou da base da aba GNSS.

## Pontos conhecidos

- **Fixo:** não se mexe.
- **Ponderado:** entra com o seu σ (por padrão 2 cm em planta e 3 cm em cota) e o ajuste pode corrigi-lo.
- **Livre:** só coordenadas aproximadas.

**Congelar** passa os pontos ajustados a fixos para os ajustes seguintes (para trabalhar por trechos). Um ponto
congelado não se mexe nem pode ser excluído sem descongelá-lo.

## Caderneta

Cada estação tem o ponto estacionado, o hi e as leituras (ponto visado, Hz, zenital, distância, hp). Estação livre: o
ponto estacionado é novo. Ré e vante: estacione num ponto conhecido. As leituras PD/PI e as séries repetidas entram
pela média. A caixa **Lig.** desliga uma leitura sem excluí-la. Os desvios-padrão do instrumento (σ Hz, σ zenital,
σ D, centragem e alturas) são ajustados por rede.

**Desfazer** e **Refazer** ficam em cima (Ctrl+Z e Ctrl+Y) e valem para o que se digita na rede escolhida. O ✕ retira na hora o
ponto, a leitura ou a estação e mostra um aviso com **Desfazer**. Congelar e descongelar não se desfazem por aqui; excluir a
rede inteira sempre pergunta.

## Ajustar

**Ajustar** calcula a rede. O resultado mostra, para a planimetria e para a altimetria, o σ₀ e o teste χ², os avisos,
as **leituras suspeitas** (com **Desligar**) e os pontos ajustados com o σ e as elipses a 95%. À direita fica o esquema
da rede. Uma leitura que não fecha por mais de 1 m fica fora do ajuste, com um aviso para conferir o nome do ponto; num
desnível que fecha com outra altura de prisma aparece a dica "fecha com prisma de…".

| Botão | O que faz |
|---|---|
| Testar fixos | ajusta de novo com cada fixo ou ponderado solto, um de cada vez: um controle ruim se mexe muito |
| Comparar… | compara os pontos ajustados com um TXT/CSV de coordenadas (pelo nome ou pelo ponto a menos de 0,5 m) |
| Exportar CSV / TXT | coordenadas ajustadas (CSV com `;`, TXT com `,`, sempre com ponto decimal) |
| Enviar para os pontos | junta os pontos ajustados aos pontos do projeto |
| Relatório… | relatório HTML A4 com o ajuste completo |

## Monografias

**Monografias…** gera um caderno em PDF com uma página por vértice: até 3 logotipos e o título, as coordenadas com o
σ, a localização em ortofoto, duas fotografias (procuradas na pasta escolhida como `<nome>.jpg` e `<nome>-2.jpg`) e o
esquema da rede. A estaca vem do eixo de uma estrada da obra ou é digitada à mão. A pasta das fotografias só é lida.
