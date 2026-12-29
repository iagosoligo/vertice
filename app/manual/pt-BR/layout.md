# Layout

A página Layout faz folhas de impressão do projeto (A4 a A0, retrato ou paisagem) com linhas, retângulos, textos,
imagens e vistas do desenho. Os layouts ficam na pasta `layouts` do projeto e são salvos automaticamente.

## Ferramentas

| Ferramenta | Tecla | O que faz |
|---|---|---|
| Selecionar | Esc | selecionar, mover e escalar; em um lugar vazio, dois cliques = retângulo, arrastar = laço (Shift adiciona, Ctrl remove) |
| Texto | T | clique onde fica o texto |
| Retângulo | R | arraste o retângulo |
| Linha | L | clique os pontos; Enter ou duplo clique termina |
| Imagem | | PNG ou JPEG |

Um clique escolhe o grupo todo (tabela, carimbo, quadrícula…); **Alt**+clique só a peça; **Shift**+clique adiciona.
Arrastar move em passos de 0,5 mm (Alt livre); as setas movem 0,5 mm (Shift 5 mm). Os cantos redimensionam mantendo a
proporção. Ctrl+D duplica, Ctrl+G agrupa, Ctrl+Shift+G desagrupa, Ctrl+Z / Ctrl+Y desfazem e refazem.

**Vista:** roda do mouse para o zoom, botão do meio ou Espaço + arrastar para mover, **F** ajusta a folha.

## Vistas do Escritório e do SIGEF

Uma vista é uma moldura com escala (1:N) que mostra o desenho do Escritório ou do SIGEF **sempre atual**. No painel
escolhem-se a escala, o centro, as camadas, os pontos e os números. **Ctrl+arrastar** dentro da vista mexe no
desenho e **Ctrl+roda** muda a escala; os cantos mudam o tamanho da moldura.

## Planta do SIGEF

No SIGEF, "Planta em layout" cria o layout da planta para editar aqui. **Atualizar da planta do SIGEF** refaz a planta
com os dados de agora e mantém o que se editou (blocos movidos, textos mudados, o que se excluiu ou adicionou). A
**escala do desenho da planta** pode ser a do SIGEF, automática ou 1:N.

## Saídas

**PDF** (igual ao que se vê) e **DXF** (folha em mm, 1:1, para terminar no CAD), na pasta das saídas, em `Layouts`.
