# SIGEF

O separador SIGEF prepara a certificação de imóveis rurais no Brasil, para o INCRA: parcelas, vértices com os
códigos do credenciado, confrontantes, a planilha oficial, os memoriais e as plantas. Como é feito para o Brasil, os
textos da página estão em português do Brasil, também quando o Vértice está em português de Portugal. Os dados ficam
no projeto, em `sigef.json`.

## Antes de começar

1. Em **Credenciado**, escreva o código do credenciado (3 ou 4 caracteres) e carregue em **Salvar credenciado**. O
   código e os contadores (**Próximo M**, **P** e **V**) são do computador e valem para todos os projetos: um número já
   dado nunca se repete.
2. Em **Imóvel**, escolha o **Sistema de coordenadas dos pontos** (por exemplo SIRGAS 2000 / UTM 23S). Sem ele, o
   programa usa o PT-TM06 e os pontos caem no sítio errado.
3. Preencha o detentor, a denominação, a matrícula, o CNS do cartório (a lupa pesquisa-o no CNJ) e o município.
4. Os pontos do levantamento vêm do projeto. **Importar pontos…** junta um CSV/TXT; **Importar sigmas…** lê as
   precisões do relatório do processamento GNSS ou da poligonal.

## Desenhar as parcelas

| Ferramenta | O que faz |
|---|---|
| ＋ Nova parcela (N) | clique nos vértices pela ordem; clique no primeiro (ou Enter) para fechar |
| Confrontante (C) | escolha os lados de uma parcela e diga quem confronta e o tipo de limite |
| Desmembrar | divide uma parcela por uma linha, por uma área ou em vários lotes ao longo da frente |
| Unir (U) | junta duas parcelas vizinhas numa só |
| Matrícula | cola a descrição da matrícula (azimutes ou rumos e distâncias), mostra o fecho e a área e passa-a a parcela |
| Servidão | desenha o eixo de um caminho de servidão; a faixa tem memorial e tabela próprios |

Cada vértice tem tipo (M, P ou V), método de posicionamento e sigmas. Os vértices que caem num ponto do levantamento
ficam ligados a ele. **Atribuir códigos** dá os números do credenciado a todos os vértices que ainda não os têm; antes,
confira os tipos, porque os números dados já não voltam a ser usados.

O quadro **Pendências** lista o que falta (códigos, sigmas, confrontantes, tipos de limite). Clique numa linha para a
ver no mapa. Ctrl+Z desfaz; **Salvar** (Ctrl+S) grava o imóvel.

## Parcelas certificadas

**Baixar do INCRA** traz do GeoPortal do INCRA as parcelas já certificadas num raio de 5 km do levantamento.
**Importar arquivo…** aceita o shapefile do SIGEF, KML, GeoJSON ou GeoPackage. Uma parcela certificada pode passar a
confrontante ou dar os seus vértices ao projeto; **Puxar do SIGEF** vai buscar os códigos, as altitudes e os sigmas
dela (pode pedir o CAPTCHA do SIGEF).

## Saídas

Em **Saídas**, escolha para que parcelas (**Gerar para**) e carregue em **Gerar tudo**: a planilha `.ods` (modelo
oficial), o memorial de cada parcela (HTML, PDF e Word) e a planta (DXF à escala e PDF). Há também **Só a planilha**,
**Só a planta**, o **SIG-RI** (shapefile para o Mapa do Registro de Imóveis do ONR) e a **Planta em layout**, que se
acaba na página Layout. Tudo vai para a pasta de saídas do projeto, em `SIGEF`.

A planilha, os memoriais e as plantas saem sempre em português do Brasil, porque são documentos para o INCRA e o
cartório, seja qual for o idioma do programa.

## Documentos e notas devolutivas

- **Documentos**: guarde os dados dos requerimentos e das declarações e carregue em **Gerar documentos…** para
  preencher os seus modelos Word (`.docx` com campos como `{{proprietario.nome}}`). A lista de campos está na janela.
- **Nota devolutiva**: cole o texto da nota do cartório (ou abra o PDF), separe as exigências, veja o que o projeto já
  tem para cada uma, escreva a resposta (há rascunhos) e gere o ofício de resposta em PDF e Word.
