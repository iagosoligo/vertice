# Vértice — funcionalidades (referência detalhada)

*Referência detalhada do que o programa faz e de como está montado. Antes era a "folha-resumo" dos chats; agora o guia de trabalho é o `CLAUDE.md`. Manter atualizada.*

*O ponto onde tudo começa.*

## O que é

Programa próprio de Iago, engenheiro geoespacial, em Viana do Castelo. Chamava-se **Consultop PointCloud** até à versão 0.6. Trabalha:
- nuvens de pontos de **drone** (fotogrametria) e **LiDAR SLAM**, com RGB;
- pontos de campo (GNSS, estação total), importados ou digitados.

Produz superfícies, **volumes e perfis**, **desenho CAD**, **cotas**, **parcelas**, projetos de **estradas, rotundas e ligações**, **relatórios** e **pontos de implantação**, em DXF, CSV, KML, LandXML e HTML/PDF, sem depender do Civil 3D. O acabamento final faz-se no **ZWCAD**. Tudo em **português de Portugal**.

Créditos (janela "Sobre", botão ⓘ ao lado do nome): criado por Iago, desenvolvido em conjunto com o Claude (Anthropic).
**Software livre:** licença GNU AGPL-3.0 (`LICENSE` na raiz, resumo e licenças de terceiros no `LEIAME.md`; a janela
"Sobre" diz-o; o instalador e o portátil levam os dois ficheiros).

## Regras de trabalho entre chats (importante)

1. **Cada chat parte do app atual completo.** Anexar o zip da pasta `app` como está instalado. Já houve vários choques: um chat que parte de uma versão antiga substitui ficheiros partilhados e apaga trabalho de outro.
2. **Instalar cada zip antes de abrir o chat seguinte.** As entregas são zips com só os ficheiros alterados, para descomprimir por cima da pasta `app`.
3. Ficheiros partilhados por quase tudo, a tratar com mais cuidado: `servidor.py`, `projeto_dados.py`, `topo_api.py`, `topo.html`, `biblioteca.py`, `grupos.py`, `geometria_dxf.py`, `janela.py`, `vertice.iss`.
4. Nos ficheiros Python partilhados, cada função nova deve ter um nome único (um nome repetido já fez uma função apagar a outra).
5. Ao juntar versões de dois chats, comparar primeiro com a base comum e só depois juntar.

## Nomes, pastas e instalação (desde a 0.7)

- **Nome à vista:** "Vértice" (janela, menus, instalador). **Pastas e ficheiros:** "vertice", **sem acento** (os `.bat` e algumas ferramentas do Windows dão-se mal com acentos).
- **Computador de desenvolvimento:** `C:\vertice` com:
  - `app\` (código);
  - `dados\` (nuvens COPC);
  - `projetos\`;
  - `saidas\`;
  - `potree\`;
  - `extras\` (instalador do ODM, opcional).

  O ambiente Python do Miniforge continua a chamar-se **`nuvem`**.
- **Cópia portátil:** `montar_portatil.bat` gera `C:\vertice_portatil`, que se abre com `Vertice.bat`.
- **Instalador:** `vertice.iss` (Inno Setup 6, UTF-8 com BOM) gera `C:\vertice_instalador\Instalar Vertice 0.8.3.exe` (a versão está em `vertice.iss`, `servidor.py` → `VERSAO` e `landxml_cmp.py`; cópia guardada em `C:\Sync\Iago\Softwares`).
  - O Python do instalador tem de incluir o **untwine** (no ambiente `nuvem`: `conda install -c conda-forge untwine`); o `processar.py` usa-o nas nuvens que não cabem na memória.
  - Instala em `%LOCALAPPDATA%\Programs\Vertice`, com o mesmo AppId de sempre (o Windows vê-o como o mesmo programa).
  - **Migração automática:** se encontrar `Programs\Consultop PointCloud`, muda para a pasta nova `projetos`, `dados`, `saidas`, `extras`, `app\config.json` e `app\recentes.json`, e só depois apaga a pasta antiga. Se algum item falhar, a pasta antiga fica e o instalador diz o que lá ficou. Os atalhos antigos são tirados.
- **Mudança de nome no computador de desenvolvimento:** `migrar_para_vertice.bat` (corre uma vez). Renomeia `C:\nuvem` → `C:\vertice` (e `_portatil`, `_instalador`) e apaga os ficheiros com o nome antigo.
- **Atualizar uma instalação:** fechar o programa e descomprimir o zip por cima da pasta `app` instalada.
- **Módulos à escolha** (`modulos.py` + `modulos.js`, carregado pelo `barra.js`): **SIGEF, Layout, Fotogrametria e Planeador de Voos**
  podem desligar-se; Início, Projeto, Visualizador, Gabinete e Biblioteca ficam sempre.
  - **1.ª vez:** sem escolha feita, o Início abre "Bem-vindo ao Vértice". Os atalhos **Portugal** (tudo menos o SIGEF),
    **Brasil** (tudo menos os Voos, cujos dados de base são de Portugal) e **Tudo** marcam as caixas; depois mudam-se à
    mão. Depois, no ⚙ → **Módulos…**.
  - Ligar o SIGEF liga o Layout (a planta do SIGEF abre-se lá).
  - Um módulo desligado **só deixa de aparecer**: o separador de cima e os botões que levam a ele ("Enviar para o SIGEF" e
    o menu do botão direito do CAD, "Enviar para layout…", "Fotogrametria" no Projeto). Continua instalado, a página abre
    pelo endereço (e aí o seu separador vê-se) e os dados dos projetos não mudam.
  - Fica em `%APPDATA%\Vertice\modulos.json` (ao lado do `perfil.json`; não vai no instalador e sobrevive a
    reinstalações), com uma cópia em localStorage para a barra não piscar. Os separadores escondidos continuam no DOM
    (`html.sem-<módulo>` + CSS), porque há páginas que lhes mexem.
- **Logótipo:** um V forte que nasce de uma linha de nível e se fecha num ponto (o vértice); lê-se também como o ▽ das cotas. Amarelo `#f2c200` sobre `#1c2126`. Ficheiros: `vertice.svg`, `vertice_simbolo.svg` (sem fundo), `vertice.png`, `vertice.ico`. Pasta da marca à parte (`vertice_marca.zip`).
- **Estilo de texto nos DXF:** `VERTICE` (antes `CONSULTOP`).

## Processamento de nuvens (`processar.py`)

- Tira o ruído, classifica o solo (SMRF no drone, CSF no MLS/TLS) e grava em COPC. Predefinições por tipo: `drone`, `mls`, `tls`.
- **Formatos de entrada** (`nuvem_formatos.py`): LAS e LAZ diretamente; **E57** (laser scanner terrestre), **PTX**, **PTS**,
  **PLY**, **PCD** e texto (**XYZ**, **TXT**, **CSV**) passam antes a um LAZ temporário (`<nome>.a_converter.laz`, ao lado
  da saída, apagado no fim), lido em fluxo pelo PDAL sem ter a nuvem toda na memória; depois o processamento é o mesmo.
  Cores de 8 bits passam a 16 (como no LAS); intensidade de 0 a 1 passa a 0–65535 e a negativa (PTS da Leica) desloca-se
  para começar em 0. Texto: com cabeçalho (X, Y, Z, I/Intensity, R, G, B…) pelos nomes; sem cabeçalho pelo número de
  colunas (3 XYZ · 4 XYZI · 6 XYZRGB · 7 XYZIRGB); separador espaço, tabulação, vírgula ou ponto e vírgula; 1.ª linha só
  com o total salta-se; vírgula decimal e colunas que não se percebem dão erro claro. O sistema é o EPSG escolhido.
  A ficha `<nome>.json` fica com a origem no ficheiro original.
- **Sem classificar** (caixa "Classificar o solo e tirar o ruído" no Início, desligada; `--sem-classificar`): só passa a
  nuvem a COPC, sem filtros nenhuns (nem o ruído sai); a classificação que o ficheiro tiver fica. Na memória se couber,
  senão com o untwine. A ficha grava `"classificada": false` (e sem `opcoes`); "Reprocessar" lembra-se da escolha.
- **Nuvens grandes (≥ 15 milhões de pontos) em blocos**, vários núcleos em paralelo:
  1. Lê a nuvem aos bocados e reparte-a em células de 15 m, numa pasta temporária ao lado da saída.
  2. **Rareia cada célula**: um representante por cubo de 5 cm (`rarear`) e, para cada ponto, o índice do seu representante.
  3. Cada bloco lê só os **representantes** do bloco com margem, corre os filtros sobre eles e passa a classe para os pontos do miolo, lidos aos bocados de 2 milhões. A memória depende da área e não do número de pontos.
  4. Grava o COPC: em memória, como sempre, ou com o **untwine** (em disco) se a nuvem não couber (pontos × tamanho × 2,5 > 60% da memória livre). `--untwine` força-o.
- Testado: 681 milhões de pontos de laser fixo (telhados, 133 × 110 m), que antes falhava por falta de memória: 4,3 milhões de representantes (0,6%), 1 h no total (44 min no untwine), pico de 19,5 GB com 14 blocos em paralelo, todos os pontos à saída. Numa nuvem de drone de 42,7 milhões dá as mesmas classes que o método antigo (99,7% dos pontos iguais; a diferença vem do alinhamento dos cubos) em metade do tempo.
- Com `--rarear 0` usa o método antigo (cada bloco inteiro com margem em memória).
- Se faltar memória, a mensagem diz em que passo foi e sugere fechar programas ou aumentar o `--rarear`.
- **"Guardar a nuvem processada em → pasta do projeto"** (corrigido na 0.8.1+; antes era ignorado e a nuvem ia sempre
  para `dados\`): a nuvem nova vai para `<projeto>\nuvens` e entra na lista de nuvens do projeto. Ao substituir uma
  nuvem que já existe, fica onde estava.
- O processamento (e os keypoints, o afinamento…) **morre com o programa** (Job Object do Windows): antes, fechar o
  Vértice a meio deixava o `processar.py` a correr sozinho.

### Keypoints de uma zona (`keypoints.py --zona`)
- Superfície (keypoints) só de uma parte da nuvem, em dois sítios:
  - **Visualizador → Camadas → "Keypoints de uma zona"** (`zona_keypoints.js`): polígono desenhado sobre a nuvem
    (Enter conclui, Backspace apaga o último, Esc cancela; os vértices arrastam-se) ou **"Usar a caixa de corte"**
    (a planta rodada da caixa 3D; a altura não conta). No fim a lista "Keypoints" recarrega sozinha.
  - **Gabinete → Superfícies → "Superfície de uma zona da nuvem…"** (`topo_zona_nuvem.js`): zona desenhada no mapa
    ou uma polilinha fechada do CAD; gera os keypoints das nuvens do projeto (por prioridade de tipo), **cria a
    superfície** com o nome escolhido e abre-a.
- Opções: nome da zona, tolerância (maior = mais simplificada), pontos **só solo** (classe 2, como sempre) ou
  **todos menos o ruído** (classes 7 e 18 fora: montes de terras, nuvens sem classificação; apanha a vegetação).
- O `keypoints.py` só lê a caixa envolvente da zona no COPC, fica com os pontos dentro do polígono e tira os
  triângulos com o centro fora (zonas côncavas não "atravessam" o entalhe). Ficheiros
  `<nome>_<zona>[_todos]_keypoints_<tol>.*` na pasta habitual; a ficha `.json` guarda a zona e as classes; nas listas
  aparecem como "Keypoints da zona “…”". Os keypoints da nuvem inteira não mudaram.

### Exportar keypoints em CSV/TXT (`exportar_keypoints.js`)
- O `keypoints.py` grava sempre `<nome>_keypoints_<tol>.txt` (E,N,Z com vírgulas, sem cabeçalho) na pasta das saídas.
- Para outro formato: **Visualizador → Camadas → Keypoints → "Exportar CSV/TXT…"** ou **Gabinete → Superfícies →
  "Exportar keypoints (CSV/TXT)…"**. Escolhe-se os keypoints, as colunas (ENZ, NEZ, PENZ, PENZD, PNEZD), o separador
  (vírgula, ponto e vírgula, espaço, tabulação), o primeiro número, a descrição (por omissão "KP"), o cabeçalho e
  .csv/.txt, com amostra das primeiras linhas. Lê o `.txt` e descarrega o ficheiro no browser (coordenadas absolutas).
- Ensaio (nuvem de drone de 13 milhões de pontos, zona em L de ~1,3 ha): 8 s; nenhum ponto nem triângulo fora da zona.

### Planta para o CAD a partir do corte horizontal (`planta_nuvem.py`, `paredes_nuvem.py`, `horizontal.js`)
Na janela **Corte horizontal** do Visualizador, secção **Planta para o CAD** (como as ortofotos vetorizadas do PointCab;
1.ª etapa: plantas de edifícios; desenho em `docs/superpowers/specs/2026-12-24-planta-nuvem-design.md`):
- **Imagem à escala** do corte que está na janela (zona toda ou só o que se vê), píxel de 5 mm a 5 cm, a preto sobre
  branco, com a cor real ou pela altura. Sai para `<saídas>/plantas/<nome>/`: GeoTIFF + `.tfw`, em blocos de 8000 px no
  máximo (nunca BigTIFF; com vários, um `.vrt`), e um **DXF** com as imagens no sítio (camada `NUVEM_IMAGEM`) e as paredes
  (camada `PAREDES`). Nunca grava por cima: o mesmo nome passa a `_2`. Limite: 36 blocos.
- **Paredes:** retas ajustadas aos pontos (reduzidos a 1 cm), uma por face; os vãos com mais de 30 cm ficam abertos; os
  cantos fecham na interseção; endireitam-se pelas direções principais só se as pontas mexerem menos de 3 cm. O que tem
  muitos pontos mas não sobe com a fatia (tampos, corrimãos) não se desenha. Num edifício de ensaio com 5 mm de ruído, os
  cantos ficam a menos de 5 mm. **Pilares e curvas** (raio de 4 cm a 30 m) saem como
  círculos e arcos; um pilar visto em mais de 200° fica inteiro. Um canto reto não vira arco: o desvio tem de ser igual a
  toda a volta e não pode haver pontos no bico. No Gabinete entram como polilinhas. **Limites:** peças cónicas ou com
  poucos pontos ficam de fora; móveis e folhagem dão linhas a
  mais; é para rever.
- No **Gabinete**, separador Referências → **Feitas da nuvem**: juntar a imagem por baixo do desenho (fica ligada ao
  ficheiro) e importar as paredes (pela importação de DXF do CAD).
- Nos pisos de cima usa-se a **cota fixa**: "acima do terreno" mede a partir do solo da rua, não do piso.

### Volumes de pilhas de madeira por secções (`pilhas.js`, `pilhas_geo.js`, `pilhas.py`)
- Visualizador → Cortes → **Medir pilhas…**. Pilha → colunas de toros; cada coluna é um contorno no perfil ao longo dela × a
  **espessura** (comprimento dos toros). Parciais, subtotal por pilha e total; sem espessura, a coluna fica fora do volume e avisa.
- Contorno **desenhado** (cola aos pontos com o modo de pick; Shift livre; Enter ou 1.º vértice fecha) ou **sugerido**: base em reta
  entre o chão das duas pontas do eixo (percentil 20), topo pelo percentil 90 em passos de 10 cm, falhas até 60 cm não partem
  a coluna. Editar: arrastar vértices, meio de um lado cria, botão direito apaga; Ctrl+Z / Ctrl+Y; avisa se o contorno se cruza.
- **Perfil por polilinha** (`eixo_geo.js`, `eixo_nuvem.py`; no bloco Perfil e, nas pilhas, **Perfil curvo**): clicam-se os vértices no 3D
  (Enter ou botão direito acaba) e o perfil sai desenrolado ao longo do eixo. Cada ponto fica no troço mais próximo; a coluna do lado é
  uma paralela. A área × espessura só está certa com o eixo pelo **meio** da coluna. Mudar um vértice do eixo é outro perfil: a coluna já
  medida fica com o eixo dela. **Para o CAD…** (fachadas e cortes) continua só para perfis retos.
- **◀ Coluna ▶** anda uma espessura para o lado. O contorno guarda-se com o eixo: encurtar, prolongar ou inverter o perfil não o muda no
  terreno. Clicar numa linha da tabela reabre o perfil. Contornos no 3D (amarelo: a escolhida). Com a janela aberta, os cliques no
  perfil não criam pontos.
- Volume **empilhado** (com os vazios); com o **coeficiente** da pilha sai o sólido (o total sólido só com todas as pilhas preenchidas).
- Guarda sozinho em `projetos/<id>/pilhas.json`. **Exportar tudo** → `<saídas>/pilhas/<data>/`: `pilhas.xlsx` (fórmulas vivas; folha
  dos contornos com E, N e cota), `pilhas_perfis.dxf` (perfis deitados), `pilhas_3d.dxf` (no sítio) e `pilhas_relatorio.html` (vista 3D do
  ecrã, planta de cada pilha com os eixos e as faixas, perfil de cada coluna).
- **Limites:** o eixo tem de começar e acabar no chão para o contorno sugerido; o chão debaixo da pilha não se vê, a base é
  uma reta. Ensaiado com uma pilha simulada (área a menos de 2%), ainda não com uma nuvem real.

### Fachadas e cortes verticais para o CAD (`corte.js`, `planta_nuvem.py`, `paredes_nuvem.py`)
Na janela do **Perfil**, botão **Para o CAD…** (2.ª etapa das ortofotos vetorizadas):
- **Fachada:** vista de frente, do lado de quem tem o A à esquerda (⇄ muda de lado); só conta a superfície mais próxima de
  quem olha. As linhas são as arestas: onde a profundidade salta mais de 4 cm ou a fachada acaba (vãos, lajes, platibandas),
  e só nas direções principais (as inclinadas só com 2 m ou mais). Camada `FACHADA`.
- **Corte:** o que a fatia atravessa (paredes, pisos, tetos), com o mesmo detetor das paredes. Camada `CORTE`.
- A largura do perfil é a profundidade; até 150 m de comprimento. Cor real, intensidade, profundidade ou preto sobre branco.
- Sai para `<saídas>/plantas/<nome>/`, como as plantas. Fica **deitada no plano: X = distância desde A, Y = cota** (não são
  coordenadas da obra); o DXF leva uma nota com A, B e a largura. No Gabinete aparece na lista, mas só se abre a pasta.
- **Limites:** zonas ralas (platibandas vistas de baixo) ficam com falhas; os arcos (portas, janelas) só a partir de 25 cm de raio.

### Fila de processamento (`fila.py`; página inicial)
- No painel "Processar nova nuvem": **"Juntar à fila"** (uma nuvem, com nome e opções próprios) e **"Escolher vários
  (fila)"** (várias nuvens de uma vez, em qualquer formato aceite; todos com o mesmo tipo, opções avançadas e destino; cada um com o nome do
  ficheiro). Com um trabalho em curso o painel abre-se na mesma e junta à fila.
- Corre **sozinha, uma de cada vez**, no servidor (trabalhador de 2 em 2 s), com o mesmo processamento do botão
  "Processar". Um erro numa nuvem não pára as seguintes (fica "Com erro", com a mensagem e as últimas linhas).
- Painel **"Fila de processamento"** (aparece quando há tarefas): estado de cada uma (à espera, a processar com o
  tempo e a última linha, feita com o resumo e a duração, com erro, interrompida), destino, ▲▼ (reordenar as que
  esperam), ✕ (tirar), **Pausar/Retomar** (a que corre acaba; a seguinte não começa), **Limpar as feitas**, Abrir;
  resumo de manhã: quantas feitas / com erro e o tempo total.
- Grava-se em `app\fila.json` (fora do git, do instalador e do portátil). Se o programa fechar a meio, a tarefa
  interrompida volta a "à espera" (recomeça do princípio) e a fila **retoma ao abrir**.
- Enquanto houver trabalho, **o Windows não suspende** (SetThreadExecutionState). **Fechar a janela** com a fila
  por acabar pergunta primeiro (`janela.py`). Nomes repetidos (já existe ou já na fila) são recusados ao juntar.
- Em ensaio (4 tarefas, uma com um ficheiro estragado, destino num projeto): o erro não parou as outras; matar o
  servidor a meio → sem processos órfãos, e ao arrancar a fila retomou e acabou; as 3 nuvens ficaram na pasta e na
  lista do projeto.
- Ainda não: outros trabalhos na fila (keypoints, afinar, pares do registo) e "desligar o computador no fim".

## Registo e georreferenciação (separador **Registo**, `registo.html`: `registo.js`, `registo_geo.js`, `registo.py`)

A pensar sobretudo no SLAM, mas serve para qualquer nuvem. Só com um projeto aberto. Desde 2026-12-07 é um
**separador próprio** na barra (a seguir ao Visualizador), com o mesmo 3D: o Visualizador ficou para picar pontos,
cortes e solo (em Camadas há o atalho "Abrir no Registo"). O separador tem dois sub-separadores no trilho:
**Registo** (tudo o que está abaixo) e **Trajetória** (correção da deriva SLAM pelos pontos da estação, mais abaixo). **Raciocínio por grupos**,
como os *clusters* do FARO Scene (o painel antigo, nuvem a nuvem, saiu).

- **Os ficheiros não mudam enquanto se trabalha:** cada nuvem tem uma matriz rígida (rotação + translação)
  guardada em `projetos\<id>\registo.json` e o Potree mostra-a já transformada (posição + quaternião da nuvem).
- **Árvore de grupos:** grupos com subgrupos e nuvens. "▣ Agrupar as ligadas" junta as nuvens (e grupos) visíveis
  num grupo novo; "＋ Grupo vazio"; **arrastar e largar** nuvens e grupos para dentro de um grupo (ou na faixa
  "largar aqui" para os tirar). Cada grupo mostra o estado: *por registar*, **✓ registado** (com o método),
  **⚠ tensão** (acima da tolerância), *mudou / mexido depois de registado*; 🔒 se está trancado; ⚓ na âncora.
  Botões do grupo: ✎ Nome, 🔒 Trancar / 🔓 Destrancar e Desagrupar (as peças ficam onde estão).
- **Peças de um grupo** = o que está logo dentro dele (nuvens e subgrupos; cada subgrupo conta como uma peça
  rígida). Regista-se de baixo para cima: primeiro os blocos de leituras, depois o grupo que os junta, e por fim
  a georreferenciação.
- **Registar este grupo:** escolhe-se o método e carrega-se em Registar. **Só mexe o que está dentro do grupo.**
  - **Aproximado:** "encontrar a posição" automático de cada peça (pela ordem da árvore) contra a âncora e as
    peças já postas, seguido de ICP. O resultado mostra a confiança de cada peça (⚠ abaixo de 1,15: confirmar).
  - **Nuvem-a-nuvem:** mede por ICP os pares de peças que se sobrepõem (pares dentro da mesma peça não se medem)
    e faz o ajuste em bloco com a **âncora fixa**. "Só reajustar" usa os pares já medidos.
  - **Pontos em comum:** "＋ Marcar ponto em comum" (clique numa peça, depois no mesmo ponto noutra) e ajuste em
    bloco com a âncora fixa (σ da marcação à escolha).
  - **Georreferenciar** pelos pontos de controlo (GNSS, estação total): "＋ Marcar ponto de controlo" (sugere o
    ponto do projeto mais próximo a menos de 3 m; também "E N Z" escrito); "usar" desligado = só **validação**.
    Duas formas: **Rígido** (por defeito: o grupo inteiro mexe como uma peça; os pontos validam e não deformam o
    encaixe interno) ou **Pontos + nuvem-a-nuvem** (as peças acertam entre si pelos pares e pontos em comum e nos
    pontos de controlo; com "Medir os pares"). Uma nuvem solta também se georreferencia (só rígido).
    Resíduos ao vivo (ΔE, ΔN, ΔZ) e EMQ do ajuste e da validação; Resíduos (CSV).
  - Graus: só translação, **rumo + translação** (SLAM nivelado; por defeito) ou rígido de 6 graus.
  - **Resultado** guardado no grupo: σ0 e redundância, pior par, pior ponto, validação, movimento de cada peça,
    tabela dos pontos e avisos (pesos robustos, inclinação aparente…). **Tolerâncias** (pares 2 cm, pontos 3 cm
    por defeito) decidem o ⚠. **"Sem controlo":** o ajuste calcula o número de redundância de cada par e ponto
    (só nas direções que as peças conseguem mexer); uma observação que nada mais confere (p. ex. uma leitura
    pendurada num só par, ou um grupo de 2 peças) dava "0,0 cm", que parecia perfeito: agora aparece "sem
    controlo", não entra no pior par/ponto e a mensagem conta-as.
  - Registado, o grupo fica **trancado** (rígido). **"↶ Voltar a antes deste registo"** repõe as nuvens e o
    registo anterior (fica no `registo.json`, sobrevive a recarregar). Registar um grupo dentro de outro já
    registado pede confirmação (o de cima terá de ser registado outra vez).
  - Em ensaio (2 leituras com o mesmo erro num bloco + 1 leitura com outro erro de 0,5° e ~0,6 m; 8 pontos de
    controlo): aproximado 117 → 0,13 cm de desencaixe interno; nuvem-a-nuvem 0,16 cm; georreferenciação rígida e
    pontos + nuvens com menos de 0,1 cm em absoluto; pontos em comum (2 pontos) 100 → 0,13 cm.
  - Num projeto real (cópia do obra A: 8 leituras SLAM, 21 pontos de estação total): georreferenciação rígida
    5,8 cm em planta / 1,4 cm em Z, com os 3 pontos maus detetados; pontos + nuvem-a-nuvem igual ao ajuste antigo;
    aproximado de uma leitura estragada (12°, 7 m) em 26 s a 1,5 cm; ICP de um par de leituras em 14 s.
- **Mover e afinar à mão** (secção recolhível do nó escolhido): botões N/S/E/O e Z ± com passo de 1 cm a 100 m;
  rodar em torno do centro (0,01° a 45°); **arrastar com o rato** (melhor em Planta; Shift + arrastar roda);
  Desfazer, Repor (nuvem solta). Mexe o nó escolhido; dentro de um grupo **trancado** mexe o grupo trancado de
  cima inteiro (o painel avisa). No 3D, os pontos marcados: círculo laranja na nuvem, quadrado azul no alvo,
  linha entre os dois e o resíduo. Os pontos guardam-se nas coordenadas da própria nuvem.
- **Gravar a nuvem transformada:** grava uma nuvem NOVA (`<nome>_reg.copc.laz`, ao lado da original, que não
  muda), com um `<nova>.registo.json` (matriz, pontos, resíduos, registos dos grupos) e troca-a no projeto; as
  ligações, os pares, os grupos e os registos passam para a nova e o visualizador recarrega. "Gravar as de
  <grupo>…" grava só as movidas do nó escolhido; "Gravar todas as movidas…" todas. Nuvens que cabem na memória gravam-se de uma vez; as grandes vão por LAS em
  partes e pelo untwine (como no processamento). Mantém classes, cores, extra dims e o sistema de coordenadas.
- **Até gravar**, os cortes, o afinamento, os keypoints e a Superfície usam o ficheiro como está; os pontos
  pickados numa nuvem movida ficam já na posição nova (o painel avisa).
- Correções manuais da classificação (`.correcoes.json`) não passam para a nuvem nova (aviso ao gravar).
- **Afinar automaticamente (ICP)** (em "Mover e afinar à mão" e nos métodos; `registo_icp.py`, só numpy/scipy):
  encosta a peça escolhida às de referência (todas as outras ligadas, ou uma escolhida) na zona onde se sobrepõem. ICP
  ponto-a-plano em 3 escalas (resolução ×4, ×2, ×1; a distância de procura encolhe), normais da referência por
  PCA, pesos robustos (Cauchy) e de planaridade (vegetação e carros contam pouco); ruído (classes 7 e 18) fora.
  Graus de liberdade: só translação, **rumo + translação** (SLAM nivelado) ou 6 graus. As direções que a
  geometria não segura (p. ex. só chão plano → E/N) não se mexem e ficam num aviso. Opções: procura até
  (0,25–5 m), resolução (0,02–0,5 m) e **só a zona à vista** (em Planta; corta pela borda do painel). Só lê a
  zona de sobreposição (COPC com `bounds` e `resolution`; a resolução sobe se a zona for grande, ~4 M pontos
  por nuvem). Corre em segundo plano (`/api/registo/icp` → tarefa) e aplica-se como mais um passo (Desfazer volta
  atrás). Mostra a distância ao plano (EMQ e mediana) antes → depois, a sobreposição, a correção e as
  iterações. Precisa de partida a menos da distância de procura (à mão ou por pontos); em ensaio recuperou
  erros de 0,5–4 m e 1–5° com menos de 1 mm de erro. Os pontos de ligação continuam a servir de controlo.
- **Ver e comparar** (modo registo; `registo_seccao.js`, `registo_seccao.py`):
  - **◐ Cores por nuvem:** cor lisa distinta por nuvem (legenda no painel) e "Outras: finas / muito finas"
    (pontos mais pequenos nas outras nuvens, vê-se a ativa através delas; a transparência do Potree soma as cores
    e fica branca nas nuvens densas). Desligar volta à aparência que estava. O mesmo botão
    está no topo do painel Trajetória.
  - **⟂ Secção vertical** (2 cliques no 3D) ou **≡ Fatia horizontal** (1 clique num ponto: a cota; a zona é a
    vista), com espessura de 1 a 50 cm. Lida no servidor **já com a posição do registo** (não gravada), por
    troços de 5 m na vertical; até 400 mil pontos por nuvem. A linha ou a caixa aparece no 3D.
  - **Janela da secção** (arrasta-se pelo topo e redimensiona-se pelo canto): uma cor por nuvem com legenda
    (esconder nuvens), zoom com a roda, arrastar a vista, ⤢ ver tudo, escala gráfica, **◀ ▶** afastar a fatia
    uma espessura, **📏 Medir** (cola ao ponto mais próximo; distância, ao longo/ΔZ ou ΔE/ΔN).
  - **✥ Mover aqui:** arrastar a nuvem ativa (ou o grupo dela) na secção — na vertical ao longo da linha e em Z,
    na horizontal em E/N (Shift + arrastar roda em torno do centro do grupo); setas = 1 cm (Shift 1 mm).
    Cada movimento é um passo de Desfazer.
  - **Cor pela distância:** os pontos da ativa (ou do grupo) pintados pela distância à nuvem visível mais
    próxima na secção (verde → vermelho até ao limite de 1 a 20 cm), com mediana, 90% e percentagem dentro do
    limite. Valida o ICP numa parede ou num muro concreto.
  - A janela relê sozinha quando as nuvens mexem (ICP, ajuste, Desfazer).
- **Ajuste em bloco** (`registo_bloco.py`, usado por Nuvem-a-nuvem, Pontos em comum e Georreferenciar): mínimos
  quadrados (Gauss-Newton) com uma incógnita por peça (as nuvens de uma peça partilham a correção, em torno do
  centro da peça). Observações: **pares** medidos por ICP (pose relativa + matriz de informação do encaixe; as
  direções que a geometria não segura entram com peso ~0; encaixe < 30% fica desligado), **pontos de controlo**
  (σ planta e Z, 2 cm por defeito) e **pontos em comum** (σ da marcação, 3 cm). Pesos robustos (Huber): o que não
  concorda perde peso e fica num aviso; no modo rumo avisa se os resíduos em Z mostram a peça inclinada (mm/m,
  para que lado) e sugere 6 graus. Dá a precisão estimada, σ0 e redundância. Em ensaio (4 faixas com erros até
  1,3° e 0,6 m): menos de 1 mm; os ficheiros gravados coincidem com a verdade (arredondamento de 1 mm).
- **Deriva das leituras SLAM: partir em troços** (`registo_trocos.py`; numa nuvem → "Deriva (SLAM): partir em troços"):
  uma leitura SLAM deriva ao longo do percurso (0,1–0,2% é normal; no obra A a leitura 7 está certa numa ponta e
  ~20 cm fora a 100–200 m) e nenhum registo rígido a põe certa em todo o lado.
  - **Parte pelo tempo** (GpsTime), não por zonas (num percurso que passa duas vezes no mesmo sítio cada passagem tem
    a sua deriva), em troços de 50 a 200 m de caminho (100 m por defeito). O caminho estima-se pelo centro dos pontos
    de cada fatia de 2 s, alisado (~20 s); não precisa da trajetória. Pede confirmação com o número de troços e o
    tamanho; recusa nuvens sem GpsTime.
  - Grava **uma nuvem por troço** (`<leitura>_t1…`, COPC com todas as dimensões, nas coordenadas da original) ao lado
    da original, que não muda mas sai do projeto; **uma só leitura** da nuvem, repartida por blocos pelos troços, e
    cada troço junta-se num COPC (writers.copc, ou untwine se não couber na memória).
  - Os troços ficam no grupo onde estava a leitura (cada um é uma peça), com a matriz dela. Os **pontos marcados**
    passam para o troço certo pelo tempo do ponto mais próximo da marcação; os **pares** com a leitura esquecem-se
    (medem-se outra vez) e a âncora passa para o 1.º troço.
  - **Juntas** entre troços seguidos (`registo.json` → `juntas`; entram no ajuste em bloco como pares de pose relativa
    com pesos dados): firmes na translação (sem degraus na costura) e flexíveis na rotação — **firmes** (0,01°; 0,5 cm),
    **normais** (0,05°; 1 cm; ~0,1% de deriva) ou **soltas** (0,2°; 2 cm), à escolha no grupo. Usam-se em
    Nuvem-a-nuvem, Pontos em comum e Georreferenciar "pontos + nuvem-a-nuvem" (no rígido o grupo é uma peça só).
    Os pares entre troços seguidos não se medem (a junta faz esse papel); entre troços não seguidos (o percurso a
    passar de novo) medem-se. O resultado mostra a maior dobra e o maior degrau das juntas (o degrau conta para a
    tensão). Desfazer e gravar as nuvens levam as juntas.
  - Em ensaio sintético (300 m em 3 troços, curvada 0,1° em cada junta): rígido 11,9 cm de erro; juntas firmes 8,2,
    normais 1,2, soltas 0,1 cm, com degraus de 0,04–0,3 cm; um troço sem pontos de controlo fica a 1,9 cm.
  - No obra A (cópia): a leitura 7 (9,3 min, ~635 m) partiu-se em 6 troços em ~7 min (uma leitura da nuvem; os
    troços somam exatamente os pontos da original). Pontos + nuvem-a-nuvem com juntas normais: L6 de 19,1 → 3,1 cm,
    pares da leitura 7 com as outras de 6–7 → ~2 cm; as juntas dobraram 0,02–0,1° com degraus de 0,7–2,1 cm.
  - Partir faz-se no servidor até ao fim (troca no `registo.json` e no projeto), mesmo que a página se feche.
- **Obras antigas** abrem como estavam: os grupos antigos aparecem **trancados** e *por registar*; os pontos de
  ligação aparecem no grupo que contém a nuvem (de controlo na georreferenciação, nuvem a nuvem nos pontos em
  comum). A caixa "Fixa" e o "Voltar a antes do último ajuste" globais deixaram de existir (agora é por grupo).
- **Encontrar a posição (automático)** (`registo_grosseiro.py`; método Aproximado e botão em "Mover e afinar à mão"): para nuvens niveladas
  (SLAM), encontra o rumo e a translação sem aproximar à mão, mesmo com a nuvem rodada e a centenas de metros.
  Lê a móvel inteira e as referências (ou só a zona à vista) a resolução grossa e faz dois mapas em planta:
  estruturas verticais (pontos de normal horizontal: paredes, muros, troncos) e amplitude de alturas. Para cada
  rumo (de 2 em 2°, depois ±2° de 0,5 em 0,5° com células de metade) a translação sai da correlação cruzada
  normalizada por FFT (só posições com ≥ 15% de sobreposição); o Z sai da mediana da diferença das cotas mínimas.
  **Confiança** = melhor encaixe / melhor encaixe diferente (> 5° ou > 3 m): com ≥ 1,15 aplica e afina logo por
  ICP (procura de pelo menos 2 células); abaixo disso mostra até 4 candidatos com "Experimentar" (cada um parte
  da posição inicial e afina por ICP; os avisos do ICP denunciam o errado). Em ensaio (rodada 37° e deslocada
  ~65 m): ~20 s, menos de 0,5 mm no fim. Em campo aberto, só com terreno, a confiança fica baixa e avisa.

### Trajetória: corrigir a deriva de uma leitura SLAM pelos pontos da estação (`trajetoria.js`, `trajetoria.py`, `trajetoria_calc.py`, `trajetoria_espaco.py`, `trajetoria_relatorio.py`, `trajetoria_mapa.js`)

Para uma leitura SLAM que vem em coordenadas locais (sem RTK) e com deriva ao longo do percurso (ex.: um alvo a
11 cm no fim da volta), com alguns alvos medidos com estação total/GNSS em ETRS89/PT-TM06. **Não parte a nuvem
nem precisa de nuvem de base**: a correção sai só dos pontos. Desenho: `docs/superpowers/specs/2026-12-07-registo-trajetoria-design.md`.

- **Fluxo:** escolher a leitura → **Preparar** (o caminho do scanner estimado pelo tempo de cada ponto, `GpsTime`;
  fica em cache em `projetos\<id>\trajetoria\<leitura>.caminho.npz`) → **pontos da estação** (Importar CSV:
  nome, E, N, Z com `;`, `,`, tabulação ou espaços, vírgula decimal, cabeçalho ignorado; os pontos do projeto
  também entram) → **＋ Marcar alvo** (clique no centro do alvo na nuvem; se o sítio foi visto em várias
  passagens, escolhe-se em qual se marcou, ou todas as fortes; depois o ponto da estação, sugerido pelo mais próximo
  quando já há cálculo) → **Calcular** → **Aplicar**. Cada alvo é **apoio** ou **verificação** (os de
  verificação não entram no cálculo e dão o EMQ honesto). Ctrl+Z / Ctrl+Y nos alvos; Esc cancela a marcação.
- **Passagens fracas:** uma passagem com menos de 20 pontos perto do clique (ou menos de 1 % da passagem com mais pontos)
  é o sítio visto de longe ou de raspão, quase nunca o alvo; aparece apagada, com "poucos pontos", e não entra em "Todas
  as fortes". As observações que já estavam marcadas revêem-se ao abrir a leitura: as fracas ficam com ⚠ e um aviso com
  **Tirar estas** (estragavam a correção: o ajuste robusto tirava-lhes o peso, mas puxavam os outros).
- **Correção pelo espaço** (por omissão; `trajetoria_espaco.py`): para o SLAM que **fechou o percurso** (a mesma
  parede vista em passagens diferentes já coincide — no edifício E, 0,4 cm). Encaixe rígido **mais** um campo de
  correção suave na planta, D(E, N) com 3 componentes, numa grelha (células de 5 m ou mais, 10 m de margem), bilinear:
  `x' = M·x + D(M·x)`. O mesmo sítio leva sempre a mesma correção, por isso **não parte a nuvem**. Observações: os
  alvos (σ 2 cm, só saem com erro grosseiro, acima de 3 σ) e, se escolher **nuvens de referência** (outras leituras já
  corrigidas que se sobrepõem), milhares de encostos ponto-plano às superfícies delas (σ 1,5 cm, mas as de cada
  célula valem juntas uma observação: não abafam os alvos; fora acima de 10 σ). **Só se confia numa referência perto
  dos alvos dela**: até 20 m (na planta) do alvo mais próximo da leitura que a deu conta por inteiro; mais longe o σ
  cresce com (d/20)², porque lá ela foi extrapolada e só pode estar menos certa (no edifício E, a parte 1 não tem os
  alvos A1/A2 e puxava a parte 2 10 cm para o lado; agora lá mandam os alvos da parte 2). Uma referência que não veio da
  Trajetória conta por inteiro. Suavidade: 2.ª diferença (1 cm; 4 cm com referências, que seguram o campo por todo o
  lado e o deixam dobrar mais — a parte 2 do edifício E tinha 19 cm de estiramento em 25 m) e "tensão" na 1.ª diferença
  (8 cm: longe dos dados acalma em vez de extrapolar). O campo é só na planta: um piso de cima deslocado à sua
  maneira em relação à outra leitura não se corrige à parte (precisa de alvos lá). Duas voltas (encostos procurados a
  50 cm e depois a 20 cm). Corre como tarefa e **não precisa de Preparar**. Mede a **coerência interna** antes e
  depois (pontos de uma passagem contra a mesma superfície vista noutra, a mais de 60 s): se piorar, avisa.
  Resultado: encosto às referências (mediana / 90 %) e coerência, também no relatório.
- **Correção pelo tempo** (as leituras já calculadas assim continuam assim): só para SLAM que **não fechou** o
  percurso — num que fechou, parte em duas as superfícies vistas em passagens diferentes (na parte 2 do edifício E:
  21 % dos pontos a mais de 3 cm, contra 1,6 % na original). Encaixe rígido (rumo + translação, para o SLAM
  nivelado, ou 6 graus) **mais** uma correção que varia no tempo: um deslocamento (e, se bem determinado, um rumo) em nós de 30 em 30 s, linear entre eles, só entre o
  primeiro e o último alvo (fora disso fica constante), o primeiro nó a zero. Mínimos quadrados robustos (Huber,
  σ = 2 cm) com suavidade (2.ª diferença: 3 mm e 0,01°), tudo num só ajuste. Cada ponto da nuvem corrige-se
  pelo seu instante: `x' = Rz(θ(t))·(M·x − P(t)) + P(t) + d(t)`, com P(t) a posição do scanner.
- **Avisos:** menos de 3 alvos de apoio → só o encaixe rígido; rumo no tempo mal determinado (σ > 0,05°) → sai e
  avisa; um alvo que não concorda com os outros fica com peso baixo e é nomeado.
- **🛰 Mapa** (`trajetoria_mapa.js`): janela flutuante (arrastar, redimensionar, roda para zoom) com os pontos da
  estação sobre a imagem de satélite (Esri, no sistema do projeto, como no Gabinete): amarelo = apoio, azul =
  verificação, cinzento = por marcar. Serve para conferir o ficheiro dos pontos, e ao marcar um alvo **clicar num
  ponto do mapa escolhe-o** como ponto da estação. Depois de calcular mostra o caminho do scanner já
  georreferenciado. Precisa de internet e do sistema do projeto (sem eles ficam os pontos sobre fundo liso).
- **Resultado** na página: EMQ do apoio e da verificação, maior correção, avisos e um gráfico do erro planimétrico
  no tempo (antes a vermelho, depois a verde, correção a tracejado).
- **Aplicar** grava uma **nuvem nova** `<leitura> - corrigida.copc.laz` (ou " (2)"…) ao lado da original, por
  blocos de 1 milhão de pontos e untwine, e acrescenta-a ao projeto logo a seguir à original (mesma camada).
  A original nunca muda. Escreve também o **relatório** `projetos\<id>\trajetoria\<leitura> - correção da
  trajetória.html` (e o PDF, se houver Edge ou Chrome): resumo, EMQ antes/depois, tabela ΔE ΔN ΔZ por alvo,
  gráfico e avisos; o botão "Abrir o relatório" abre-o.
- **Grava-se sozinho** em `projetos\<id>\trajetorias.json` (alvos, modo, pontos da estação, modelo, nuvem
  corrigida e relatório de cada leitura), à parte do `registo.json`.
- Ainda não: a sobreposição entre leituras como restrição (passo opcional, se fizer falta); formatos de
  trajetória exportados pelo software do scanner (à espera dos ficheiros de ensaio).

## Separador Planeador de Voos (`voos.html`, `voos.js`, `voos_plano.js`, `voos.py`)

Antes "Voos". Dois sub-separadores sobre o mesmo mapa: **Preparação** (o que está abaixo: blocos, pedidos do cliente,
eixos, concelhos, zonas UAS, autorizações, pastas) e **Plano de voo** (a missão de cada voo, com o motor do
Fotogrametria › Planear). Não depende dos projetos do Vértice: tem os seus próprios projetos, cada um numa pasta à
escolha (pode ser na NAS). Desenho e etapas seguintes: `docs/superpowers/specs/2026-12-07-planeador-voos-design.md`.

**Preparação** — um SIG simples para organizar planos de voo por blocos (substitui o QGIS + GeoPackage, que dava erros na NAS).

- **Projeto = uma pasta com ficheiros simples.** `vertice_voos.json` é a única fonte (blocos, pedidos, voos);
  as pastas, os KML e os CSV são gerados a partir dele em cada **Gravar** (Ctrl+S). Sem base de dados, nada fica
  bloqueado na rede. Escrita atómica (temporário + troca), cópias em `_copias\` (30) e **revisão**: se outra
  pessoa gravou entretanto, a gravação é recusada em vez de escrever por cima. De minuto a minuto guarda só o JSON.
- **Estrutura criada:** `01 - Braga\` (bloco) → `01.01_PRFN - Braga - Braga - Aveleda a Ferreiros\` (voo), com
  `<voo>.kml` (só a linha do eixo, para o DJI FlightHub 2) e `<voo> - coordenadas.csv`. Em cada bloco:
  `<bloco> - conjunto.kml` e `<bloco> - autorizações.csv`; na raiz: `Autorizações por concelho.csv` e
  `_pedidos do cliente\` (os ficheiros importados). Mudar um nome muda o nome da pasta; apagar um voo só apaga
  a pasta se não tiver ficheiros do utilizador.
- **Nome do voo:** `NN.MM_CÓDIGO - Distrito - Concelho - descrição` (NN bloco, MM voo, código do cliente do projeto).
  Distrito e concelho preenchem-se sozinhos pela CAOP; a descrição tem uma sugestão ("freguesia A a freguesia B").
- **Pedidos do cliente:** importar KML, KMZ, SHP, GeoJSON ou GeoPackage (pontos e linhas). Ficam a vermelho; passam a
  verde quando um voo do bloco os cobre (dentro do corredor). Anéis de 500 m e 1 km à volta de cada pedido.
- **Eixo do voo:** desenha-se à mão sobre o satélite (Esri) ou o mapa (OSM), com o comprimento em tempo real.
  Editar: arrastar vértices, criar a meio de um troço, tirar (botão direito ou Delete), prolongar no início ou no
  fim, inverter. Desfazer/refazer (Ctrl+Z / Ctrl+Y).
- **Voos em área:** "⬠ Polígono" (P; fecha-se com Enter, duplo clique, botão direito ou clique no 1.º vértice) e
  "▭ Retângulo" (R; dois cliques num lado e um terceiro para a largura). A área fica cheia no mapa e edita-se pelos
  vértices, também no lado que fecha (pelo menos 3). Na lista e nos detalhes mostra os ha, a área e o perímetro e,
  por concelho, a área que lá cai; a margem à volta (os metros de corredor) conta para as zonas UAS e para os
  concelhos onde só toca. Um pedido fica coberto se estiver dentro da área ou da margem. O KML do voo é o polígono;
  os CSV das autorizações ganham a coluna "Área no concelho (ha)" só quando há áreas.
- **Encaixe** (caixa "Encaixe" na barra do mapa; fica lembrada): ao desenhar (eixo, polígono, retângulo, reta de
  dividir) e ao arrastar um vértice, o cursor prende-se a menos de 10 px a um **vértice** de outro voo ou de um pedido
  (quadrado azul) ou, se não houver, a um ponto de um **lado** (×). Assim os voos vizinhos partilham a fronteira.
  Com **Alt** carregado não encaixa.
- **Dividir por uma reta** ("✂ Dividir", X, com um voo selecionado): dois cliques dão a reta, que se prolonga para os
  dois lados; enquanto se escolhe o 2.º ponto, os pedaços aparecem a cores. Uma área corta-se em pedaços (num polígono
  côncavo podem sair mais de dois) e um corredor parte-se em cada ponto onde a reta atravessa o eixo. O voo fica com o
  **maior pedaço** (área) ou o **1.º troço** (corredor), com o número, o nome e o plano; os outros passam a **voos
  próprios** no fim do bloco, com os números seguintes, a mesma descrição com "(2)", "(3)"… e os parâmetros do plano
  copiados (sem descolagem nem pontos de apoio). Se o voo tinha partes, ficam desatualizadas. Ctrl+Z desfaz.
  As partes por tempo não se dividem (divide-se o voo e parte-se de novo).
- **Voos de um ficheiro ou do CAD:** no painel do bloco, "Voos de um ficheiro…" (KML, KMZ, SHP, GeoJSON, GeoPackage
  ou DXF, este no sistema do projeto: com projeto ligado ou sistema escolhido) e "Voos do CAD do projeto ligado…".
  Um diálogo mostra as linhas e polígonos (com o comprimento ou a área) e cria um voo por cada um escolhido: as
  fechadas dão áreas, as abertas corredores; os furos dos polígonos e os pontos ficam de fora.
- **Partir um voo em partes** (área ou corredor; "✂ Partir…" nos detalhes do voo): **por minutos por voo** (cada parte
  acaba na última linha de voo que ainda cabe) ou **por número de partes** (tempos o mais parecidos possível, por
  exemplo uma por bateria). Os minutos medem-se com o motor do plano (linhas, passagens entre linhas, paragens por
  foto e voltas), **sem a ida e volta desde a descolagem**. Um diálogo mostra antes as partes no mapa, com cores, e os
  minutos e as linhas de cada uma. Nas áreas o corte é uma reta paralela às faixas, a meio entre duas; nos corredores
  é ao longo do eixo. Uma linha que sozinha passa dos minutos fica numa parte só dela (com aviso).
  - **O voo original fica igual** (autorizações, `conjunto.kml`, relatório). As partes são subvoos
    `01.03.01_PRFN - … - Parte 01`, cada uma numa **subpasta** da pasta do voo, com o seu KML e o CSV das coordenadas;
    mudam de nome com o voo e apagam-se com ele (só as que têm apenas ficheiros gerados pelo Vértice).
  - Na lista, uma dobra "Partes (N)" debaixo do voo; selecionar uma parte mostra-a no mapa (tracejada, com o original
    ténue) e nos detalhes: nome, minutos, linhas, estado, "Abrir a pasta" e "Plano de voo da parte". A geometria das
    partes não se edita.
  - Se a geometria, o tipo ou os parâmetros do plano do original mudarem, aparece o aviso de **partes desatualizadas**;
    "Partir de novo" substitui-as (a parte com o mesmo número fica com a mesma subpasta). "Desfazer as partes" e
    Ctrl+Z tiram-nas. No relatório, a folha do voo traz o quadro das partes.
- **Voos já voados:** o estado "Voado" (de um voo ou de uma parte) fica **verde** no mapa e na lista (o "Autorizado"
  passou a roxo para não se confundirem); uma área voada fica cheia de verde e, num voo partido, as partes voadas
  aparecem a verde tracejado por cima do voo. Cada bloco mostra na lista quantos já estão voados ("3/10 voados"; um
  voo com todas as partes voadas conta).
  - **Linhas executadas** ("✓ Linha executada" no bloco): desenha-se à mão por cima do que já se voou (basta um traço a
    atravessar cada voo). Ao terminar, um diálogo lista os voos (ou partes) por voar que a linha **atravessa**, em que
    **entra** (áreas) ou que **acompanha** a menos da meia largura do corredor em pelo menos metade do eixo, todos
    marcados; desmarcam-se os que não foram voados e "Marcar como voados" muda o estado (Ctrl+Z desfaz). Quando todas
    as partes de um voo ficam voadas, o voo também. As linhas ficam no bloco (`executadas` no `vertice_voos.json`:
    nome, data, linha), a azul-claro no mapa com o nome ou a data, numa dobra "Linhas executadas (N)" da lista; nos
    detalhes edita-se o nome e a data, vê-se que voos ainda por voar atravessa e apaga-se (sem mudar os estados).
    Geometria em `VOOS_GEO.voosExecutados` (`voos_geo.js`).
- **Limites (CAOP 2025, DGT):** distritos, concelhos e freguesias no mapa. Por voo: concelhos e freguesias por onde
  passa (com metros), aviso quando passa por mais de um concelho ou quando só o corredor toca noutro.
- **Zonas UAS por país** (`voos_zonas.py`; campo **País** do projeto, Portugal por omissão; os projetos antigos não
  mudam). As fontes estão em `appoos_fontes_zonas.json` (país, entidade, endereço, formato, licença; acrescentar um
  país é uma linha): Portugal (ANAC), Brasil (DECEA), Suíça e Listenstaine (BAZL), Luxemburgo; os países sem
  autorização de redistribuição (Espanha, Alemanha...) ficam sem endereço e importa-se o ficheiro. Cada país tem o seu
  ficheiro em `voos_dados\`; lê-se ED-269 e ED-318. No mapa, com as cores da fonte (o mapa pede só as zonas da parte
  à vista); clicar mostra restrição, alturas, validade e entidade. Por voo: zonas em que o corredor toca.
  "Atualizar" descarrega da fonte do país; "Importar ficheiro…" usa um JSON ED-269/ED-318.
  - **Brasil:** espaços aéreos condicionados (P, R, D), CTR e ATZ do GeoAISWEB (WFS do DECEA) e as **FRZ** da
    ICA 100-40/2026 (operação padrão / aerolevantamento), calculadas para cada aeródromo e heliponto: à volta da pista
    0 ft até 1740 m, 100 ft até 2350 m, 200 ft até 2960 m, 300 ft até 3570 m; cones de aproximação (±20°, vértice a
    300 m da cabeceira) 0/100/200/300 ft até 3550/4480/5400/6320 m; helipontos em círculos de 1740 a 3570 m.
    Aeródromos sem pista publicada: anéis à volta do ponto, marcados como aproximados. Numa vista com mais de 4°
    as FRZ não se mostram (aproximar). Sempre: "Referência; a autorização é sempre no SARPAS."
  - **Altura do voo:** com o plano do voo feito, cada zona do voo diz se, à altura do plano, o voo entra ou passa
    por baixo (limite inferior acima do solo; ao nível do mar não se sabe sem o terreno); aviso quando passa o
    limite de alguma zona. O relatório traz a mesma coluna.
  - **Fora de Portugal:** sem CAOP nem CSV de autorizações por concelho; coordenadas métricas em UTM do fuso
    (tabela, CSV e relatório).
- **Municípios do Brasil (IBGE)** (`voos_limites.py`): no Brasil, a malha municipal do IBGE faz o papel da CAOP —
  UF no lugar dos distritos e municípios no lugar dos concelhos (sem freguesias). Nos Dados de base, com o país em
  Brasil, **Descarregar do IBGE** grava `voos_dados\limites_br.gpkg` (qualidade máxima, cerca de 45 MB; as malhas
  mais leves desviam-se do limite até 1,3 km e 6 km); também `python voos_preparar.py --brasil`. Não vai no
  instalador. No mapa, UF e municípios; por voo, os municípios por onde passa (metros ou hectares), com os avisos de
  mais de um município e de só o corredor tocar noutro; os campos do voo chamam-se UF e Município. O relatório
  traz o quadro dos municípios. Continua sem CSV de autorizações (a autorização é no SARPAS).
- **Coordenadas dos vértices:** tabela por voo em WGS84 (decimais ou graus/min/seg) ou PT-TM06 (UTM fora de Portugal), com botão de
  copiar; a mesma tabela vai para o CSV da pasta do voo.
- **Relatório do bloco** (`voos_relatorio.py`): no painel do bloco, **Relatório…** grava o projeto e cria na pasta do
  bloco `<bloco> - relatório.html` (um ficheiro só, com as imagens dentro) e, se houver Edge ou Chrome, o
  `.pdf` (A4), que se abre no fim. Traz: resumo (voos, km de eixo, concelhos/autorizações, pedidos cobertos, área
  dos corredores), mapa geral do bloco, quadro dos voos, concelhos, zonas UAS com restrição, pedidos do cliente e
  uma folha por voo (mapa com o corredor, comprimento, início e fim, estado, notas, concelhos e freguesias, zonas
  UAS e coordenadas dos vértices em WGS84 e PT-TM06; nas áreas: ha, área e perímetro, sem início nem fim). Os mapas saem com o fundo que estiver escolhido (satélite ou
  mapa), sempre com limites e zonas. O relatório só se refaz quando se pede; acompanha a mudança de nome do bloco.
- **Definições do projeto:** código do cliente, metros de corredor por lado (50) e comprimento máximo de um voo (aviso).
  Em "Plano de voo: sistema e relevo": **projeto do Vértice ligado** (os planos usam o sistema e as superfícies/pontos
  dele para seguir o terreno) ou, sem ligação, o **sistema**: automático (PT-TM06 no continente; UTM no resto — Madeira
  28N, Açores 26N, Brasil 2xS…), PT-TM06 ou outro EPSG. Um projeto ligado que deixou de existir dá um aviso e o plano
  segue sem relevo, com o sistema automático. **"Importar os planos da Fotogrametria…"** (do projeto ligado, ou do
  escolhido na lista) cria um voo por plano do Fotogrametria › Planear, com os parâmetros, a descolagem e os pontos de
  apoio, no bloco "Importados da Fotogrametria" (outra vez: acrescenta, com aviso), e liga o projeto se ainda não houver
  ligação; os planos de lá ficam como estão. `voos.html?importar_planos=<projeto>` faz o mesmo ao abrir.
- **Caminhos longos:** as pastas e os ficheiros dos voos gravam-se mesmo acima de 260 caracteres sem depender da
  opção do Windows (prefixo `\?\`).
- **`vertice_voos.json` versão 2:** `ligacao`, `sistema` e o `plano` de cada voo (parâmetros, descolagem e pontos de
  apoio em WGS84). Os projetos da versão 1 abrem e gravam igual; os voos sem plano geram os mesmos ficheiros.

**Plano de voo** (`voos_plano.js`; servidor `/api/voos/plano/opcoes`, `calcular`, `gcps`, `exportar`):
- Escolhe-se o voo (lista ou clique no mapa); as partes de um voo partido vêm logo a seguir a ele ("↳ 01.03.01 …"),
  cada uma com o seu plano (começa com os parâmetros do original) e o KMZ exportado para a sua subpasta. Sem eixo nem
  área pede-se para o desenhar na Preparação. Numa área há
  "Direção das linhas" (vazia = automática) e "Grelha cruzada" em vez da largura da faixa; o resultado mostra os ha.
- Os mesmos campos do Planear: drone (e os meus drones, os mesmos da Fotogrametria), fotos, exportar para (DJI Fly,
  Pilot 2, Litchi ou só planear), GSD ou altura, largura da faixa (começa no dobro do corredor das autorizações, entre
  40 e 200 m), sobreposições, velocidade, fotos paradas ou em andamento, seguir o terreno (só com projeto ligado), gimbal.
- Resultado ao vivo: altura, GSD, pegada, linhas e fotos, waypoints, tempo e missões (cores no mapa), avisos. No mapa:
  a faixa, o caminho do drone por missão, as fotos (com zoom), a descolagem (H) e os pontos de apoio.
- **Descolagem e pontos de apoio:** "H Descolagem" e "▲ Ponto de apoio" (Shift: verificação) no mapa; arrastar;
  botão direito apaga; "Sugerir distribuição" (o espaçamento pedido). Tudo entra no desfazer e no Gravar.
- **Exportar:** grava o projeto e põe na pasta do voo `<voo>.kmz` (ou `<voo> - missão N de M.kmz`; CSV no Litchi),
  `<voo> - plano.kml`, `<voo> - plano.dxf` (no sistema do plano) e `<voo> - pontos de apoio.csv`. Só se fazem ao
  exportar (não em cada Gravar); mudam de nome com o voo e apagam-se com ele.
- **Fotogrametria › Planear:** no topo, "Abrir no Planeador de Voos" e "Levar os planos deste projeto" (só com planos).
  O Planear antigo continua lá, fechado em "Usar o Planear antigo (este projeto)"; com o módulo Planeador de Voos
  desligado fica aberto, como antes.
- **Dados de base:** `app\voos_dados\` (fora do git). Gerar ou atualizar: `python voos_preparar.py`.
- **Linhas elétricas (OSM)** (`voos_energia.py`; desenho em `docs/superpowers/specs/2026-12-13-voos-linhas-eletricas-design.md`):
  nos Dados de base, com o projeto aberto, **Descarregar do OSM** / **Atualizar** pede ao Overpass (três servidores, um a
  seguir ao outro) as linhas (`power=line|minor_line`), as torres e os postes da zona de cada bloco e guarda só o que
  fica a menos de 1 km da caixa de algum voo ou pedido em `linhas_eletricas_osm.json`, na pasta do projeto: serve sem
  internet no campo e é partilhado pela NAS (no obra B: ~2 min, 1256 linhas, 5421 apoios, 0,7 MB). Se o OSM falhar, o
  ficheiro anterior fica. Classe pela tensão máxima: ≥150 kV muito alta (vermelho), ≥45 kV alta (laranja), ≥1 kV média
  (ciano), abaixo baixa (cinzento); sem tensão, `line` conta como alta e `minor_line` como média. No mapa, a caixa
  **Linhas elétricas** (lembrada); torres a partir do zoom 13, postes a partir do 15; clicar numa linha mostra a classe,
  a tensão, o nome, o operador e a referência. Nos detalhes do voo, **Linhas elétricas (OSM)**: as que passam a menos de
  100 m do eixo ou da área (distância, "cruza" ou "dentro"); alerta vermelho com linhas de alta/muito alta tensão no
  corredor (meia largura) ou a cruzar, alerta com média/baixa tensão no corredor e com a descolagem do plano a menos de
  50 m de uma linha. Sem altura dos cabos, sem linhas enterradas; o relatório e as exportações não mudam. Pode faltar
  alguma linha no OSM: confirmar no local.
- **Por fazer:** traçar o eixo pela linha férrea/estrada do
  OpenStreetMap; KMZ de rota linear do FlightHub 2.

## Separador GNSS (`gnss.html`, `gnss.js`, `gnss_mapa.js`, `gnss.py`) — fases 1 a 4

Pós-processamento GNSS estático do projeto, em fases (desenho: `docs/superpowers/specs/2026-12-09-gnss-design.md`).
Módulo à escolha ("GNSS", em ⚙ → Módulos). Os dados ficam em `projetos\<id>\gnss\` (`gnss.json`, `brutos\` com as cópias dos
RINEX — o original nunca muda — e `relatorios\`). Tempos sempre em tempo GPS.

- **Preparar cada computador (sozinho, uma vez, com internet):** ao abrir, a página pede `/api/gnss/preparar`
  (`gnss_preparar.preparar_falta`), que descarrega só o que falta; a faixa mostra o andamento e, se falhar, **Tentar de novo**. O
  `montar_portatil.bat` corre `--falta` antes de copiar: num computador novo só fica por descarregar o ANTEX (cerca de 60 MB). Os
  testes desligam-no com `VERTICE_SEM_PREPARAR`. À mão: `python gnss_preparar.py --tudo` (no `nuvem`). Põe em
  `app\gnss_bin\` o **RTKLIB-EX 2.5.1** (rtklibexplorer, BSD-2: `rnx2rtkp`, `convbin`) e o **crx2rnx** (RNXCMP 4.2.0 da
  GSI), descarrega o ANTEX `igs20.atx` para a cache e faz a lista da **RBMC** (`app\gnss_dados\rbmc.json`) a partir dos
  descritivos em PDF do IBGE (coordenadas oficiais SIRGAS2000, época 2000,4; 212 estações; 5 descritivos noutro formato
  de PDF — FORT, NAUS, RNNA, TOPL, UBAT — ficam de fora). `gnss_bin` e `gnss_dados` ficam fora do git, mas o portátil e o
  instalador levam-nos (copiam a pasta `app` inteira). Também descarrega o modelo de velocidades **VEMOS2022** do SIRGAS
  (`gnss_dados\VEMOS2022.TXT`, ITRF2020, grelha de 1°). 
  Nas opções da sessão, **Velocidades até 2000,4 (Brasil)**: Automático (VEMOS2022) ou **VEMOS2009**, o modelo
  anterior do SIRGAS (`gnss_dados\VEMOS2009.TXT`, descarrega-se do SIRGAS na primeira vez). Ensaio na base 0027 de obra C:
  o nosso PPP em ITRF na época bate com o do IBGE a 1,6 cm, mas em SIRGAS2000 ficava a 6,3 cm só pela velocidade
  (VEMOS2022 13,8/−3,7 mm/a contra 11,6/−2,7 implícitos no IBGE); com o VEMOS2009 ficou a 2,8 cm (não se sabe que modelo o IBGE usa hoje). Na triangulação o
  modelo quase não pesa (estações e base andam juntas).
- **ReNEP:** `gnss_renep.json` (no git), 46 estações tiradas da tabela oficial da DGT (`ReNEP-Coordenadas.pdf`,
  2026.07.31) e conferidas com as coordenadas planas da própria tabela (≤ 4 mm). Continente em ETRS89 (com PT-TM06 e
  altitude ortométrica); Madeira e Açores em ITRF93/PTRA08. CASC: altitudes referidas à marca na base do pilar (1,021 m).
- **Importar RINEX…** (janela do Windows): RINEX 2.11 e 3.x, também `.gz`, `.zip` (o primeiro ficheiro de observações) e
  Hatanaka `.crx`/`.??d` (com o crx2rnx). Lê marcador, recetor, antena e altura (editável), posição aproximada
  (lat/lon em GMS e altitude elipsoidal), início, fim, duração, intervalo, número de épocas e sistemas. Lê em fluxo
  (um dia a 1 s não entra todo na memória) e aguenta os blocos de acontecimentos sem data (horários da ReNEP). Sem
  posição aproximada: aviso, sem mapa nem sugestões.
- **Mapa de satélite** (Esri) com as sessões (●, a atual a amarelo) e as estações mais próximas (▲ RBMC verde, ReNEP
  azul; roda = zoom, arrastar = deslocar; clicar numa estação marca-a/desmarca-a). Ao importar marcam-se as **3 mais
  próximas** (até 500 km); a lista mostra as 8 mais próximas com a distância.
- **Descarregar:** para a janela da sessão (com 10 min de folga de cada lado) as estações marcadas — **RBMC** diários
  (15 s) pela API do IBGE (`/api/v1/rbmc/dados/rinex3/...`), **ReNEP** horários (5 s) pelo FTP da DGT — as **efemérides
  transmitidas** do IGS (BRDC no BKG, sem login; as órbitas da RBMC não respondem) e o **ANTEX**. Sessões que passam da
  meia-noite GPS levam os dois dias. Cache partilhada entre projetos em `%APPDATA%\Vertice\gnss_cache\` (o que já lá
  está não se volta a pedir); cada ficheiro fica com ✓/✗ e a razão. Para a fase 2 já há os endereços das **precisas**
  (SP3 + CLK finais do IGS, com os rápidos como alternativa enquanto os finais não saem).
- **Processar a base (fase 2a)** — bloco "Base" do painel, ativo quando as descargas estão todas ✓:
  - um **vetor estático do RTKLIB** por estação marcada (`gnss_rtklib.py`): o Vértice junta as horas da ReNEP (ou os
    dois dias da RBMC) num só RINEX cortado à janela — o `rnx2rtkp` não aceita vários ficheiros da estação. Opções do
    **Automático** (ver "Opções de processamento" abaixo): L1+L2, máscara 15°, **só GPS**, fix-and-hold, ratio 3,
    efemérides transmitidas, ANTEX igs20; vetores **< 10 km** com a ionosfera do broadcast e Saastamoinen, os **mais
    longos com a ionosfera (STEC) e o atraso zenital estimados**; 30 s em sessões de 1 h ou mais. A antena do
    utilizador com a altura editada; aviso se a antena não estiver no ANTEX. Vetor flutuante entra assinalado; vetor
    sem solução fica de fora e o ajuste segue com os outros. Cada vetor guarda as opções com que foi calculado.
  - **Épocas (RBMC):** cada estação é levada de 2000,4 à época do meio da sessão com a velocidade do VEMOS e o ponto
    ajustado volta a 2000,4 com a sua (resultado em **SIRGAS2000 2000,4**). **ReNEP:** ETRS89 (PT-TM06), sem correção
    de época; na Madeira e nos Açores, ITRF93/PTRA08 (PTRA08 / UTM 25N, 26N ou 28N). Não se misturam RBMC e ReNEP,
    nem continente e ilhas, na mesma base.
  - **Ajuste MMQ** (`gnss_ajuste.py`): média pesada das posições dadas pelos vetores, σ₀, teste χ² a 95% e resíduos
    normalizados em E/N/h; a estação que **puxa mal** acha-se por eliminação sucessiva (|w| > 3), mas a solução usa
    todas — desmarca-se a estação e volta-se a processar. Com duas estações não se distingue qual (nota); com uma, sem
    redundância. Precisões a priori = as do RTKLIB + 5 mm + 0,2 ppm em planta e 10 mm + 0,4 ppm em altura (as do
    RTKLIB são de milímetros mesmo a 120 km e o χ² nunca passava); finais = covariância do ajuste × σ₀² quando σ₀ > 1.
    χ² abaixo do intervalo diz-se "abaixo" (vetores mais coerentes do que as precisões a priori), sem alarme.
  - **Antes × depois:** "antes" é a posição usada no campo (E, N, h elipsoidal no sistema de saída; vazia = a do
    cabeçalho do RINEX). Saída em PT-TM06 (ReNEP) ou UTM do fuso SIRGAS 2000 (RBMC), ou no sistema do projeto se for
    um destes. Fica guardado em `sessao.base` do `gnss.json`.
  - **Relatório…** (`gnss_relatorio.py`): HTML A4 em `gnss\relatorios\<sessão>.html` (abre-se no navegador): sessão e
    equipamento, referencial e época (velocidades), opções, vetores, ajuste e resíduos, coordenada final (GMS,
    cartesianas, projetadas, σ), antes × depois, avisos e a citação do VEMOS.
  - Ensaio real (ReNEP, 1 h a 5 s): CASC contra IGP0 e ARRD → vetores fixos, coerentes a 3 mm em planta; em altura a
    tabela da DGT não bate entre a IGP0 e a ARRD (~5 cm) e o ajuste aponta-o (σ₀ alto, precisões alargadas).
- **Base por PPP (fase 2b)** — botão **PPP** no bloco Base (só precisa da sessão: descarrega o que falta), em
  alternativa à triangulação; resultado à parte (`sessao.ppp`):
  - `rnx2rtkp` em PPP estático (`gnss_rtklib.processar_ppp`): **só GPS** (os produtos do IGS são só GPS), L1+L2 livre
    da ionosfera, troposfera e gradientes estimados, marés sólidas, máscara 10°, PCV/wind-up/eclipses, rover a 30 s;
    ambiguidades **flutuantes** (o RTKLIB não as fixa em PPP) → aviso abaixo de 4 h.
  - **Produtos** (`gnss_descargas.ficheiros_precisas`): SP3 + CLK do IGS no BKG, o **final** se já saiu (meses depois)
    senão o **rápido** (dia seguinte), cada um guardado na cache com o seu nome; sessão de hoje → erro claro.
    Ao abrir a página, para os PPP feitos com os rápidos pergunta-se ao BKG (HEAD, sem descarregar) se os finais desses dias
    já saíram (`finais_sairam`, `/api/gnss/finais`); se sim, aviso na lista e no PPP, com **Calcular com as finais**.
  - **Referenciais** (`gnss_referenciais.py`, Helmert de 14 parâmetros conferidas com o PROJ): Brasil → ITRF2020 levado
    a 2000,4 com o VEMOS e passado a ITRF2000 = **SIRGAS2000** (como o IBGE-PPP); Portugal continental → **ETRF2000**
    (EPSG:10586). Madeira, Açores e o resto do mundo → erro (sem fórmula oficial simples para o PTRA08).
  - Painel: coordenada, σ (do RTKLIB, otimistas), antes × depois e **Triangulação − PPP** quando há as duas.
    **IBGE-PPP…** (Brasil) abre a página do serviço e mostra o RINEX no Explorador. O relatório ganha a secção PPP
    (produtos, opções, ITRF2020 na época, transformação com os parâmetros, velocidades) e a diferença entre os dois.
  - Ensaios reais: BRAZ 24 h → −0,4 / −1,5 / +1,2 cm (E/N/h) da coordenada oficial; IGP0 24 h → −5,7 / 0,4 / −4,8 cm
    da tabela da DGT (o desvio em E vem da tabela, como na CASC); CASC 1 h → 4 cm em planta.
  - As horas da ReNEP mudam os tipos de observação do BeiDou: o `juntar_rinex` faz agora a união dos tipos (uma
    triangulação longa contra a ReNEP falhava).
- **Verificação dos dados** (`gnss_verificar.py`, rota `/api/gnss/verificar`, bloco "Verificação" do painel):
  posição simples do `rnx2rtkp` (só GPS, efemérides transmitidas; descarrega-as se faltarem) ao longo da sessão,
  ≥ 10 s. Janelas de 2 min: parada se a dispersão em planta ≤ 3 m; períodos parados juntam janelas seguidas a ≤ 5 m
  (≥ 2 min). **A antena mexeu-se** se > 5% do tempo está em janelas não paradas ou se algum período parado fica a mais de
  5 m do mais longo. Mostra ✓/⚠, gráfico (afastamento em planta e altura × tempo, períodos a verde, janela escolhida a
  azul), a tabela dos períodos com **Usar** (põe a janela nas opções), falhas (> 3 intervalos) e satélites (aviso
  abaixo de 5). Faz-se sozinha antes de processar ou do PPP; com a antena a mexer-se, **processar e PPP recusam-se**
  (400 com a sessão, que a página mostra) até se escolher uma janela ou marcar **Calcular mesmo assim**.
- **Opções de processamento** (`gnss_opcoes.py`, `sessao.opcoes`, gravadas pela rota `/api/gnss/sessao` com
  `opcoes: {...}` ou `null` para repor): por defeito **Automático**. Constelações (G/R/E/C; aviso quando há mais do que
  GPS), máscara, intervalo, **janela de cálculo** (tempo GPS, cortada à sessão; aviso abaixo de 20 min), ionosfera
  (broadcast, STEC estimada, livre da ionosfera), troposfera (Saastamoinen, ZTD estimado), ambiguidades (fix-and-hold,
  contínuo, instantâneo, flutuante) e ratio; **altura** vertical ao ARP, vertical ao centro de fase (sem correções de
  antena) ou **inclinada** até à borda (√(h² − r²) − borda); **centro de fase acima do ARP** à mão quando a antena não
  está no ANTEX. O PPP usa a máscara, o intervalo e a janela (sempre só GPS). O resultado e o relatório mostram a
  janela, o intervalo, a máscara, a altura usada e o modelo de cada vetor; aviso na página se as opções mudaram depois.
- **Resultados preliminares:** resíduo E/N/h de cada vetor no ajuste, modelo do vetor (curto/longo), **convergência do
  PPP** (gráfico da diferença para a solução final e as horas até ficar abaixo de 10 cm em planta; aviso se não
  convergiu) e a **Comparação** PPP × Triangulação × **IBGE-PPP** (E, N, h do relatório do IBGE escritos à mão,
  `sessao.ibge`; também no relatório).
- **Porque mudou o Automático (2026-12-18):** num ensaio real (base de 5,5 h no Sul de Minas, estações a 48, 53 e 122 km)
  as opções antigas (GPS+GLONASS+Galileo, ionosfera transmitida) davam 0,1–0,3 m em planta e −0,7 a −0,9 m em altura
  contra o PPP; só GPS com a ionosfera e a troposfera estimadas dá 3 cm em planta e 0,5 cm em altura (também com 1–2 h).
  Uma segunda sessão tinha a antena a andar (pare-e-siga de 1–2 min) e dava dezenas de metros: é o que a verificação
  apanha agora.
- **Fase 3 — pontos do rover contra a base** (`gnss_rover.py`, rota `/api/gnss/rover`): cada sessão tem um **papel**
  (`papel: "rover"` + `base_id`; sem papel = base). **Importar** aceita vários RINEX de uma vez (janela do Windows com
  escolha múltipla, ou `caminhos`); um ficheiro dentro da janela de uma base, a menos de 50 km e com no máximo metade da
  duração, entra como rover dela (também quando a base vem no mesmo lote); o marcador repetido passa a nome do
  ficheiro. Na lista os rovers aparecem por baixo da base (✓ fixa, ~ flutuante, ✗ DGPS/erro). **Processar o rover**
  (ou **Processar todos** na base): vetor do RTKLIB com a base fixa na coordenada da base, os RINEX dos dois cortados à
  janela comum, as efemérides da base, a antena e a altura de cada um (`ant2-anttype`/`ant2-antdelu` dados à mão; as
  estações RBMC/ReNEP continuam com `*`), as opções de processamento do rover (Automático: vetor curto). Guarda o vetor
  (ΔXYZ e covariância realista) em `sessao.rover`; o ponto é sempre **base + vetor** (`ponto`, calculado na hora).
  **Confirmação pelo código diferencial:** corre também o DGPS (mediana e dispersão); se a fase difere mais de 3 m em
  planta ou 6 m em altura, o ponto fica com o **DGPS**, marcado a vermelho, com σ = dispersão. Mostra o **sinal L1**
  médio do rover e da base e avisa quando o do rover está 6 dB abaixo (obstruções). Na base, **Coordenada da base para
  os rovers** (`coord_rovers`: Automático = IBGE-PPP se escrito, senão triangulação, senão PPP): mudar (ou escrever o
  IBGE-PPP mais tarde) muda logo os pontos, sem processar. Tabela **Pontos (rovers)** na base (base + pontos, solução,
  E/N/h, σ planta/h; σ = vetor ⊕ base); o relatório da base (também pedido de um rover) traz a secção dos pontos.
  A verificação de um rover usa as efemérides da base e **só avisa** (não bloqueia).
- **Verificação com ruído (2026-12-18):** os limites de movimento crescem com o ruído da posição simples (2× o 1.º
  quartil da dispersão das janelas, mínimo 3 m/5 m); avisa que só apanha movimentos maiores. Sessões com menos de
  20 min verificam-se com todas as épocas.
- **Ensaio real dos rovers (2026-12-18, obra C, base A):** 11 ocupações de 2–15 min a ~600 m da base, só com o sinal
  ~10 dB abaixo do da base (33 contra 45 dB-Hz: debaixo de árvores) e saltos de ciclo constantes; o RTKLIB dava
  "fixas" com ratio 3–14 a dezenas de metros (até 120 m em altura) do DGPS, com qualquer combinação de constelações,
  máscaras e limiares. Com a confirmação, todos ficam DGPS (σ de metros). O vetor zero (a própria base com outra
  altura) fecha a 0,3 mm: o cálculo está certo, os dados é que não dão para fixar.
- **Fase 4 — RTK e saídas** (`gnss_rtk.py`, `gnss_saidas.py`; rotas `/api/gnss/rtk/importar|alterar|apagar|relatorio`
  e `/api/gnss/saidas`): **Importar RTK…** (área "RTK e saídas" à esquerda) lê o CSV da coletora (cabeçalho em pt/en;
  UTF-8 ou Windows-1252; `,` ou `;`; ângulos em GMS ou graus) com a base de cada ponto (Base ID, Base Latitude/
  Longitude, **Base Height** = marco; a Base Altitude é o ARP), ou um CSV simples sem cabeçalho (nome, N, E, h ou
  nome, lat, lon, h). Os pontos agrupam-se pela base do RTK; cada grupo liga-se sozinho à base processada a menos de
  50 m (também a uma processada depois) ou escolhe-se à mão ("— sem translação —" fica assim). **Δ = base corrigida
  (coordenada escolhida para os rovers) − base do RTK** em E/N (pela lat/lon projetada na EPSG da base) e h
  elipsoidal; calcula-se na hora, por isso escrever o IBGE-PPP muda logo os pontos. Num CSV sem base escrevem-se E/N/h
  da base do campo. σ = HRMS/VRMS ⊕ σ da base; avisos para flutuante/DGPS/autónoma e Δ > 5 m. Relatório da
  translação (base do RTK, corrigida, Δ, pontos antes e depois). A cópia do CSV fica em `gnss/rtk/`.
  **Pontos finais**: bases (PG1 triangulação, PG9 PPP/IBGE-PPP), rovers (PG1; PG8 se DGPS) e RTK (PG6), nomes
  repetidos com " (2)"; **Exportar CSV** (cabeçalho, σ, método) / **TXT** (P E N Z D) em `gnss/saidas/`, ponto
  decimal; **Enviar para os pontos do projeto** como a importação `csv:GNSS` (origem GNSS; reenviar substitui; nomes já
  usados por outros pontos ficam de fora); **Enviar para o SIGEF**: σ (lat = N, lon = E, h) e método em
  `sigef.json → sigmas_pontos` (cria o ficheiro se faltar); o SIGEF passa a dar esse método aos vértices criados
  nesses pontos (`metodoDoPonto` em `sigef.js`; antes só os σ).
- **Ensaio real (2026-12-18):** o CSV de 28/5 de obra C tem a base no mesmo marco da base A processada: ligou-se
  sozinha com Δ = 1,6 cm E, 4,6 cm N, −5,8 cm h (a base do RTK veio da SPC1 a 47 km); 380 pontos exportados. Os 20
  rovers de 3/6 dão o mesmo que os de 4/6 (sinal 28–35 contra 42–46 dB-Hz, fase incoerente → DGPS).
- **Controlo por partes** (`gnss_partes.py`, rota `/api/gnss/partes`, botão por baixo do resultado da triangulação e do
  PPP): a mesma sessão em 3 pedaços iguais (2 se não couberem 3; mínimo por pedaço 20 min na triangulação e 1 h no PPP),
  com as opções, a altura e as estações do resultado. Mostra a diferença de cada pedaço para o resultado e a maior entre
  pedaços; fica em `sessao.base.partes` / `sessao.ppp.partes` (perde-se ao processar de novo) e vai no relatório.
- **Bancada de validação** (`gnss_bancada.py`, linha de comandos): trata estações permanentes como pontos desconhecidos e
  compara com a coordenada oficial (`--caso ALVO:DIA:ESTAÇÕES --horas 1,2,4,24 --partes --sem-rede --csv`).
  Resultado de 2026-12-22 (221 cálculos no Automático; EESC, MGIN, SJSP e SPC1 em 3 dias, vetores de dezenas a centenas de
  km; BRAZ só em PPP; sem as sessões da tarde e noite de 2026-06-03, ver abaixo). Erro mediano / máximo, em cm:

  | Duração | Triangulação, planta | Triangulação, altura | PPP, planta | PPP, altura |
  |---|---|---|---|---|
  | 1 h | 1,2 / 10,4 | 2,7 / 10,8 | 4,8 / 51,4 | 2,1 / 175,1 |
  | 2 h | 1,2 / 2,3 | 1,6 / 4,8 | 3,6 / 47,8 | 2,8 / 20,5 |
  | 4 h | 0,9 / 2,4 | 1,7 / 4,2 | 3,4 / 6,0 | 1,6 / 10,3 |
  | 24 h | 0,8 / 1,9 | 1,6 / 2,7 | 3,2 / 4,1 | 1,2 / 2,4 |

  - **O PPP tem um desvio que não passa com o tempo:** com o VEMOS2022, 1,5 a 4,1 cm para sul (24 h). Com o VEMOS2009 passa
    a 0,8 a 2,0 cm para norte nas estações de SP e MG (−0,3 cm na BRAZ) e a mediana em planta a 24 h desce de 3,2 para
    2,2 cm. É a velocidade acumulada desde 2000,4; na triangulação quase não pesa.
  - **σ do PPP otimista:** 0,4 a 0,5 cm em planta a 24 h, contra 3 cm de erro. O da triangulação cobriu sempre o erro (≤ 2σ).
  - **O controlo por partes é um alarme, não uma medida do erro:** não acompanha os erros pequenos (correlação ≈ 0) nem vê
    desvios fixos. Nas sessões com erros grandes que se puderam partir, as partes discordaram mais de 15 cm em planta ou
    30 cm em altura; mas houve sessões boas em que também discordaram.
  - **Efemérides incompletas:** o BRDC de 2026-06-03 do BKG acaba às 18 h; as triangulações das 20–24 h saíram flutuantes com
    0,3 a 1,8 m de erro (σ de 1,3 m) e as das 22–24 h sem solução. A triangulação avisa agora do período coberto
    (`gnss_descargas.falta_efemerides`), e um BRDC guardado antes de o dia acabar volta-se a pedir.
- **Correção do PPP pelas RBMC vizinhas** (`gnss_vizinhas.py`, só Brasil; opção `vizinhas`, ligada por omissão — **muda os PPP
  calculados de novo**, os guardados ficam como estavam): PPP do dia inteiro das RBMC marcadas (ou das 3 mais próximas até
  500 km), com o mesmo modelo de velocidades; soma-se ao ponto a média (oficial − PPP) pelo inverso da distância, só em E/N.
  Ficam de fora estações sem dados ou com mais de 15 cm de diferença; sem nenhuma, aviso e PPP sem correção. σ em planta com
  a incerteza da correção. O PPP de cada estação e dia fica em `gnss_cache/ppp_vizinhas/`. A tabela acima é sem ela. Com ela
  (EESC, MGIN, SJSP, SPC1; mediana / máximo em planta, cm): 2 h 1,4 / 6,4; 4 h 1,2 / 3,1; 24 h 0,9 / 1,8.
  Com as mesmas estações na triangulação, os dois métodos deixam de ser inteiramente independentes em planta.
- **Coordenada conhecida da base** (`gnss_rover.fixa`; `fixa` na sessão): E, N no sistema de saída (o `EPSG` aparece na página) e
  h elipsoidal ou altitude do geoide. Põe `coord_rovers` = "fixa"; os rovers e os RTK calculam-se sem triangulação nem PPP, e as
  efemérides e o ANTEX descarregam-se ao processar o rover. Sem σ: a precisão dos pontos é só a do vetor. Confere-se com a
  triangulação (aviso acima de 10 cm em planta ou 20 cm em altura), com o PPP ou, à falta deles, com o cabeçalho (100 m). Nas
  saídas o método do SIGEF vai como PG1, com aviso para confirmar. Na rede, estas bases ficam fixas e, no grupo delas, as
  triangulações às estações oficiais só servem de conferência; mudar uma conhecida faz caducar as redes aceites. Ensaio: PRPI fixa
  na coordenada oficial, UFPR como rover (12,5 km, 2024-01-17, duas sessões de 2 h): erro do rover 0,3 e 1,1 cm em planta e
  0,6 e 0,7 cm em altura.
- **Rede de bases** (`gnss_rede.py`, `/api/gnss/rede`; botão **Ajustar em rede…**): vetores curtos entre as bases com
  20 min ou mais em comum e até 50 km, só os independentes (a árvore mais curta), e um MMQ com os vetores às estações oficiais,
  que ficam fixas. Os vetores longos de m bases simultâneas à mesma estação pesam como um só. Vetores sem solução fixa ficam de
  fora. O ajuste é uma proposta (`rede` no `gnss.json`); **Aceitar** grava `rede` em cada base e põe-na em uso
  (`coord_rovers`), sem tocar na triangulação; reprocessar uma base faz caducar a dela. Avisa se o χ² passa o limite.
  Cada triangulação pesa segundo o seu próprio σ₀: a que não passa no teste pesa pouco, e a página diz qual é.
  **Mesmo ponto em dias diferentes**: bases a menos de 1 m que nunca gravaram juntas; se o utilizador marcar que são o mesmo
  marco, são uma só incógnita. O mapa mostra os vetores (amarelo entre bases, vermelho tracejado os que ficaram de fora) e
  **Relatório…** gera `relatorios/rede.html`.
  Ensaio com a RBMC (PRPI–UFPR 12,5 km, GUAI–MSMN 18 km, POAL–RSSL 31 km; 8 combinações de par e dia, de 2023 a 2026; sessões
  de 1, 2 e 4 h; 66 com vetor fixo entre as bases, 6 sem ele), mediana / 90 % / máximo: erro entre as duas bases em planta
  1,6/12,9/22,3 → 0,9/2,3/22,3 cm e em altura 4,3/9,6/110 → 4,1/9,8/91 cm; erro absoluto em planta 1,8/9,1/23,9 → 1,8/3,7/24,8
  e em altura 3,2/7,8/112 → 3,3/7,7/108 cm. O mesmo marco em dois dias (354 pares): planta 2,0/13,3/45,9 → 1,9/3,4/16,4 e altura
  3,1/7,4/50,8 → 2,3/5,6/13,8 cm. Limites: em 5 das 66 o vetor curto, dado como fixo, tinha mais de 5 cm de erro em planta ou 15 em
  altura; quando é ele que está mal a rede estraga a altura, e o χ² só avisou numa. Com o peso, os números saíram das
  triangulações guardadas (os vetores curtos foram reconstituídos), não de uma nova passagem completa pelo RTKLIB.
- **Satélites suspeitos** (`gnss_sugestoes.py`; só na triangulação com dois ou mais vetores): pelos resíduos do RTKLIB, em
  blocos de 10 min, os satélites com a fase 3× acima dos outros ou com saltos seguidos, em todos os vetores. Só aparecem se um
  vetor não fixou ou se a maior discordância passa de 8 cm. **Experimentar sem eles** (`/api/gnss/ensaiar_cortes`) não grava;
  recomenda-se aplicar se a discordância descer mais de 30 % sem perder vetores fixos. No máximo 3 satélites, e sobram 6 ou mais.
  Ensaio (SPC1 e MGIN, 2024-06-04, 1 h e 2 h, 2 ou 4 satélites estragados de propósito, 32 sessões): o corte às cegas piorou
  mais de 2 cm em planta em 5; com sinais de problema houve 4, e a regra recomendou os 3 que melhoraram (3D: 28→22, 15→9 e
  5→1 cm; no primeiro a planta piorou, de 6 para 12 cm) e rejeitou o que piorou. A regra foi afinada nestes mesmos dados e os estragos são simulados: falta vê-la no campo.
- **Altitudes pelo geoide** (`geoide.py`; grelhas com `python gnss_preparar.py --geoide`): altitude = h − ondulação.
  Brasil: hgeoHNOR2025 (altitude normal, Imbituba; Santana dentro do polígono do Amapá) ou, à escolha, o hgeoHNOR2020;
  Portugal continental: GeodPT08 (Cascais; © DGT + FCUL, CC BY 4.0). Madeira, Açores e fora das grelhas: sem altitude.
  Calcula-se ao mostrar (não se grava) para a base, o PPP, os rovers e os pontos finais; σ = o de h com o do modelo.
  O CSV ganhou quatro colunas no fim (Altitude, sigma_Altitude, Ondulacao, Geoide); no TXT e nos pontos do projeto o Z continua
  a ser a altura elipsoidal, salvo escolha (chaves `geoide` e `cota_saida` do `gnss.json`); se algum ponto não tiver altitude,
  recusa em vez de misturar. O SIGEF usa a elipsoidal. Verificação em Portugal: contra as altitudes da tabela da ReNEP
  (41 estações) mediana 0,0 cm e 73 % a menos de 4 cm (as maiores diferenças, MERT, TAVI e GUAD, 17 a 25 cm); igual ao PROJ.
  No Brasil falta conferir com uma RN; entre os modelos de 2025 e 2020, nas 212 RBMC, −1 cm de média e 12 cm de dispersão.
- **Processar todas as bases** (lista da esquerda, com duas ou mais): descarrega o que falta e faz a triangulação de cada uma.
  **Tirar … e processar de novo**: aparece com três ou mais vetores quando uma estação puxa mal e diz quanto a base mudou.
- **Satélites × tempo, com cortes** (`gnss_satelites.py`, rota `/api/gnss/satelites`; secção em cada sessão, base
  ou rover, a seguir à Verificação): uma linha por satélite em ≤ 360 colunas de tempo, cor pelo sinal médio (verde ≥ 40,
  laranja 30–40, vermelho < 30 dB-Hz, cinzento sem sinal no RINEX), traços brancos nos **saltos de ciclo** (LLI da fase
  L1 ou, como muitos recetores não o preenchem, salto > 8 cm + 1 mm/s na combinação livre da geometria λ1·L1 − λ2·L2,
  GPS L1/L2 e Galileo E1/E5a), linhas azuis na janela de cálculo. Arrastar numa linha corta esse satélite nesse
  período; clicar no nome tira-o todo; clicar num corte desfaz; **Tirar os cortes**. Os cortes ficam em
  `opcoes.cortes` (validados em `gnss_opcoes`; contam como opções personalizadas) e aplicam-se a uma cópia do RINEX
  (`juntar_rinex(..., cortes)`) no processar da base, no PPP e no rover (no rover também os da base, `cortes_base`);
  RINEX 2 vai sem eles, com aviso. O resumo das opções e o relatório mostram os cortes. O mapa guarda-se em
  `gnss/satelites/<id>.json` (refaz-se se o RINEX mudar; apaga-se com a sessão). Leitura: ~1 s para 5,5 h a 1 s.
  Ensaio: no rover R1 de obra C, cortar os 7 GPS fracos deixa 4 satélites e o RTKLIB não dá solução: nestes
  dados cortar não chega.

## Separador Redes (`redes.html`, `redes.js`, `redes.py`, `redes_ajuste.py`, `redes_ler.py`, `redes_relatorio.py`, `redes_monografias.py`) — etapas 1 e 2 de 3
Ajustamento de poligonais e redes de estação total por mínimos quadrados (desenho
`docs/superpowers/specs/2026-12-10-redes-design.md`). Módulo à escolha, precisa de projeto; dados em
`projetos/<id>/redes/redes.json` (várias redes por projeto), saídas em `redes/saidas/`, relatórios em `redes/relatorios/`.
- **Entrada:** à mão (pontos conhecidos e caderneta por estação: ponto visado, Hz, zenital, distância inclinada ou
  horizontal, hp, ligada; hi por estação), **colar da folha de cálculo** (ponto, Hz, zenital, distância, hp separados por
  tabulação), **CSV/TXT de observações** (colunas adivinhadas e confirmadas; o formato `ST_0001,hi,n.º,ponto,Hz,V,D,hp`
  da estação reconhece-se sozinho) e **caderneta do Civil 3D (.fbk)** (UNITS, SCALE FACTOR, NEZ conhecidos, NE SS
  aproximadas, STN, PRISM, AD VA). Pontos conhecidos também dos pontos do projeto ou da base do separador GNSS (com σ).
- **Pontos:** fixo (não se mexe), ponderado (entra com o seu σ; por omissão 2 cm / 3 cm) ou livre (só aproximadas).
  **Congelar** passa os pontos ajustados a fixos para os ajustes seguintes (trabalho por troços); não se mexem nem se
  apagam sem descongelar.
- **Ajuste** (`redes_ajuste.py`): planimetria 2D (direções com uma orientação por estação — estação livre ou em ponto
  conhecido com ré e vante —, distâncias reduzidas com o fator de escala "auto" = projeção × altitude, ou um número) e
  altimetria 1D (desníveis trigonométricos com curvatura e refração k = 0,13). Médias das leituras CE/CD e séries
  repetidas. Pesos do instrumento (σ Hz, σ zenital, σ D = a + b ppm, centragem, alturas; por rede e por estação).
  Aproximadas por irradiação e resseção **por consenso** (uma leitura com o nome trocado ou um Hz errado não as
  estraga: um ponto visto de várias estações fica onde a maioria concorda); uma leitura
  que não fecha por mais de 1 m fica **fora do ajuste**, à vista e com aviso para conferir o nome. σ₀, teste χ² a 95%,
  redundância, resíduos normalizados (|w| > 3 → suspeita, por eliminação sucessiva; num desnível suspeito que fecha
  com uma altura de prisma redonda, a dica "fecha com prisma de 2,20 m (está 1,60 m)" e um aviso), elipses a 95%, σ por ponto,
  pontos sem verificação (irradiações). Rede mal determinada → diz que pontos/orientações faltam.
- **Resultado:** σ₀ e χ² da planimetria e da altimetria, avisos, leituras suspeitas com **Desligar** (a leitura fica
  desligada, não se apaga), pontos ajustados; esquema da rede à direita (linhas a vermelho nas suspeitas, elipses).
- **Testar fixos:** volta a ajustar com cada ponto fixo ou ponderado solto, um de cada vez; tabela com ΔE, ΔN, Δh
  (ajustado − dado), w = Δ/σ (com o σ das coordenadas dadas, por omissão 2 cm / 3 cm, também nos fixos) e o σ₀ sem ele;
  "não encaixa" com w > 3 por eliminação sucessiva (um controlo mau puxa os vizinhos). Não grava nada. Na P1 todos
  os controlos encaixam (≤ 2 cm); com 10 cm postos de propósito num deles, só esse fica marcado.
- **Comparar…:** compara os pontos ajustados com um TXT/CSV de coordenadas (entregues, outro ajuste, verificação GNSS,
  relatório `.lso` do Civil 3D): separado por `;` (vírgula decimal), tabulação, `,` ou espaços; cabeçalhos e linhas com
  outros números ficam de fora. Emparelha pelo nome (sem distinguir maiúsculas; o mesmo nome a mais de 1 m é outro ponto)
  e, os que sobram, pelo ponto mais perto a menos de 0,5 m; descobre sozinho N antes de E e a coluna dos nomes
  (n.º, E, N, h, nome da estação). Tabela ΔE, ΔN, ΔEN, Δh (Vértice − ficheiro) e resumo (máx. e média, sem os fixos).
  Não grava nada.
- **Saídas:** Exportar CSV (`;`, com σ) e TXT (`,`), sem cabeçalho e sempre com ponto decimal; Enviar para os
  pontos (os não fixos, descrição "vértice" ou "irradiação"); Relatório HTML A4 (opções, pontos de partida, resumo,
  avisos, esquema em SVG, coordenadas com σ e elipses, cotas, orientações, observações com resíduos).
- **Ensaio real** (poligonal P1, Bloco 5, caderneta `caderneta.fbk` do Civil 3D, só lida): a planimetria fica a menos de
  1,5 cm das coordenadas entregues; o ajuste encontrou dois nomes trocados (112 → 2090, que é o 2089; 118 → 2088) e a
  altura do prisma errada em 111 → 210 (1,60 em vez de 2,20 do ficheiro de campo). Com os blocos 1 e 5 lidos da base do
  Civil 3D (e o prisma e um Hz com 5 gon a mais corrigidos): Bloco 1 a ≤ 5 mm e Bloco 5 a ≤ 11 mm (média 7 mm) das
  coordenadas entregues, cotas a ≤ 7 mm.
- **Monografias** (etapa 2, botão "Monografias…"; desenho `docs/superpowers/specs/2026-12-11-redes-monografias-design.md`):
  caderno em PDF com uma página A4 por vértice — cabeçalho com até 3 logótipos (copiados para o projeto) e o título;
  identificação ("(Controle)" nos fixos/ponderados) e PK; coordenadas M/P/h e σ (dos ajustados, os do ajuste; dos fixos,
  os do ponto) no sistema do projeto ("PT-TM06 – ETRS89"); localização em ortofoto da Esri (450 m × 129 m, com cache)
  com o vértice e uma seta; duas fotografias procuradas na pasta escolhida (`<nome>.jpg` e `<nome>-2.jpg`, sem
  distinguir maiúsculas; ou escolhidas à mão), reduzidas a 1600 px e direitas pela orientação EXIF; bloco de
  ajustamento com o esquema da rede (vértice destacado) e a nota do MMQ (editável). PK pelo eixo de uma estrada da obra
  (a mais de 200 m do eixo não se mostra) ou escrito à mão; vários blocos num só caderno, pela ordem do PK (um vértice
  em dois blocos fica com o bloco onde foi ajustado); vértices a tirar com uma caixa; irradiações sem verificação ficam
  de fora. Sem internet ou sem fotografia a página sai com o quadro vazio e um aviso; sem o Edge fica o HTML.
  Configuração em `redes.json` → `monografias`; saídas em `redes/monografias/`. As pastas do cliente só se leem.
- **Por fazer:** etapa 3 (importadores GSI e JobXML, vetores GNSS na rede, ajuste 3D combinado como alternativa).

## Ligação às IAs (`ia.py`, `vertice_mcp.py`, `ia_pagina.js`, `sigef_ia.js`, `topo_parcelas_ia.js`) — etapa 1: parcelas e SIGEF

- **O que é:** a IA que o utilizador já usa (Claude Desktop, Claude Code, Gemini CLI, Copilot no VS Code, LM Studio…,
  qualquer uma que aceite servidores **MCP** locais) passa a ler e editar o projeto aberto no Vértice. O Vértice não
  guarda chaves nem senhas e não paga nada: a IA é a do utilizador. Desenho em
  `docs/superpowers/specs/2026-12-15-ia-mcp-design.md`.
- **Ligar:** ⚙ → Módulos → **Ligação às IAs** (desligada de raiz, também nos atalhos Portugal/Brasil/Tudo). Em "Como
  ligar a sua IA" está o bloco para pôr na configuração da aplicação de IA (no Claude Desktop:
  `claude_desktop_config.json`), com o `python.exe` e o `vertice_mcp.py` desta instalação. O Vértice tem de estar aberto.
- **Como funciona:** o `vertice_mcp.py` (só biblioteca padrão) recebe os pedidos da IA e passa-os ao servidor do Vértice
  (porta e chave em `%APPDATA%\Vertice\ia_ligacao.json`, escritas a cada arranque; sem a chave o pedido é recusado).
  O servidor só aceita as ferramentas da lista do `ia.py`. As leituras fazem-se no servidor; as edições fazem-se na
  **página aberta do projeto**, que pergunta de meio em meio segundo se há pedidos e os executa com as mesmas funções
  dos botões. Enquanto a IA está a usar o projeto aparece "IA ligada" no canto.
- **Três níveis:** *ler* (livre); *editar* (livre, cada mudança fica no **Desfazer** e aparece no aviso com "IA: …";
  no SIGEF **a IA não salva**, é o utilizador quem salva; no Gabinete grava-se como sempre, automaticamente);
  *confirmar* (atribuir códigos do SIGEF e apagar parcelas: a página pede confirmação ao utilizador). Sem a página do
  projeto aberta, as edições são recusadas com a indicação do que abrir; as leituras vão aos ficheiros gravados.
- **Ferramentas:** `projetos`, `pontos` (por nomes, intervalo ou texto), `sigef_imovel` (imóvel, parcelas com área do
  SGL, lados, confrontantes e pendências), `gabinete_parcelas`, `sigef_criar_parcela` (pelos nomes dos pontos; o
  servidor lê as coordenadas), `sigef_preencher_imovel`, `sigef_confrontante` (lados de um vértice a outro, tipo de
  limite), `sigef_vertices` (tipo, método, sigmas), `sigef_atribuir_codigos`, `sigef_apagar_parcela`,
  `gabinete_criar_parcela` (polilinha na camada PARCELAS e a parcela ligada a ela).
- **Por fazer:** ensaio real com uma aplicação de IA; mais módulos (CAD, Redes, Voos…); o ChatGPT só liga a servidores
  MCP na internet (fica para outra etapa, se fizer falta).

## Separador SIGEF (`sigef.html`, `sigef.js`, `sigef_geo.js`, `sigef.py`)

Georreferenciamento de imóveis rurais para a certificação no SIGEF (INCRA, Brasil). Separador próprio na barra de cima
(precisa de um projeto: usa os pontos do levantamento e o EPSG do projeto, ex.: 31983 SIRGAS 2000 / UTM 23S).
Os textos da página estão em **português do Brasil**.
- **Credenciado** (do perfil ativo no ⚙, vale para todos os projetos): código de 3 ou 4 caracteres e próximo número de M,
  P e V. Cada código tem os seus contadores (outro perfil com outro código numera à parte; apagar o perfil não apaga
  a numeração do código). Mudar o código aqui muda o do perfil ativo. Guarda-se em `%APPDATA%\Vertice\sigef_credenciado.json` (não vai no instalador nem se perde ao reinstalar). Os códigos
  (`ABCD-M-00001`, 5 algarismos como na planilha) só os dá o servidor; os contadores só andam para a frente (não se pode baixar abaixo do maior já dado)
  e fica o registo de cada código dado (projeto e data). Um ponto cujo nome já é um código SIGEF mantém-no.
- **Imóvel:** os campos da folha "identificacao" da planilha oficial (modelo 1.4): natureza do serviço, detentor (tipo de
  pessoa, nome, CPF/CNPJ), denominação, situação, natureza da área, código do imóvel, CNS, matrícula, município(s); e, para
  o memorial, outros proprietários (um por linha ou, se cada um ocupar várias linhas, separados por ";") e comarca. Valores padrão dos vértices novos (tipo, método, sigmas).
- **Parcelas:** "＋ Nova parcela" e clicar nos vértices pela ordem — encaixam num vértice existente, senão num ponto do
  levantamento, senão cria-se um vértice virtual (V). Clicar no primeiro ou Enter fecha; Backspace tira o último; Esc
  cancela. Fecham sempre no **sentido horário**; "1º" muda o vértice inicial. Parcelas vizinhas partilham os vértices.
- **Grupos de pontos** (lista na barra do mapa, só aparece se o projeto tiver grupos): só os pontos de um grupo do
  Gabinete aparecem e se usam ao clicar (parcelas, edição, servidões); fica lembrado por projeto. Os sigmas importados
  e as parcelas vindas do Gabinete usam sempre todos os pontos.
- **Receber do Gabinete** (`sigef_receber.js`; no Gabinete: botão "Enviar para o SIGEF" no CAD, com polilinhas fechadas
  escolhidas, e "Enviar para o SIGEF…" nas Parcelas, com a escolha das parcelas): cada polígono passa a parcela do
  imóvel, no sentido horário; cada vértice liga-se a um vértice que já existe ou a um ponto do levantamento a menos de
  2 cm (código pelo nome do ponto, tipo, método e sigmas padrão ou importados, dados de vértice certificado), senão fica
  virtual. Vai por localStorage e a página SIGEF abre com `?receber=1`. Ctrl+Z desfaz. No Gabinete, os símbolos dos
  vértices vindos do SIGEF (camadas `SIGEF_VERTICE_*` e `SIGEF_SERVIDAO_PONTOS`) não contam para as áreas fechadas
  (parcelas, cotas de área): antes, o contorno dava a volta aos círculos e, ao voltar, os vértices ficavam virtuais (V).
- **Enviar para o Gabinete** (Saídas; `sigef_gabinete.py` + `topo_sigef.js`): abre o Gabinete no CAD com o painel de
  importação já cheio (o mesmo do DXF) com o desenho do imóvel em coordenadas reais, em camadas `SIGEF_`: lados por tipo
  de limite (com a altitude dos vértices; lados e vértices partilhados uma vez só), símbolos dos vértices, códigos (sem
  sobreposições), confrontantes, mudança de confrontação, nome e área das parcelas, servidões e pontos E. Textos em mm
  de papel. "Substituir o que já veio do SIGEF" tira primeiro o que estava nessas camadas (reenviar não duplica); o
  resto do desenho não muda. Ctrl+Z desfaz.
- **Caminhos de servidão** (opcionais; botão "Servidão" na barra do mapa e secção "Servidões"; `servidao_geo.js` +
  `sigef_servidao.js` + `sigef_servidao.py`): clicar nos pontos do eixo (agarra aos vértices e aos pontos; Enter
  acaba, Backspace tira o último, Esc cancela), depois nome, largura à esquerda e à direita (2 m por omissão) e prefixo
  dos pontos (E). A faixa tem cantos em esquadria e as pontas cortadas na divisa da parcela onde está o eixo (o eixo
  prolonga-se até ela; longe da divisa, a ponta é reta). Os pontos E1, E2… numeram-se no sentido horário a começar
  numa boca e ficam no `sigef.json` (`servidoes`); **não usam os códigos do INCRA**. Tabela (altitude interpolada nos
  pontos do levantamento, geodésicas, azimutes, distâncias, área SGL e perímetro), memorial próprio ("MEMORIAL
  DESCRITIVO – SERVIDÃO DE PASSAGEM", HTML/PDF/.docx, com a largura da faixa), larguras, refazer o eixo, juntar os
  pontos aos do projeto (substitui os do mesmo nome) e apagar; tudo com Ctrl+Z.
- **Pendências da parcela**: lista no painel da parcela, uma linha por vértice (sem código, método, sigmas, precisão…)
  e por lado (sem tipo de limite, sem confrontante). Clicar aproxima o mapa a esse vértice ou lado, que pisca a
  vermelho, e mostra a linha na tabela.
- **Restituir matrícula** (botão "Matrícula" na barra do mapa; `matricula_geo.js` + `sigef_matricula.js`), fase 1: cola-se
  a descrição da matrícula e o Vértice preenche a tabela dos lados. Lê tabelas de certidão (`P01-P02 150°56'43" 10,2956m`,
  várias colunas por linha, ordenadas pelo encadeamento), memoriais em texto corrido ("… distância de … e azimute plano de …
  chega-se ao ponto …", "… com azimute de … e distância de … até o vértice …", também com rumos) e linhas soltas; apanha a
  coordenada do 1.º vértice ("posição X/Y", "N … E …"), a área registrada ("05,69,79ha", "ha", "m²") e os confrontantes (de
  cada lado ou por troços "P01-P34 …"). Direções: azimute, rumo (NE/SE/SW/NW, também O e L), ângulo horário ou ângulo
  interno (o sentido escolhe-se pelo fecho) a partir do azimute do 1.º lado; distâncias em metros, braças ou varas.
  Mostra o fecho (erro, ΔE/ΔN, 1:N), a área plana e a do SGL e a diferença para a registrada; se o erro é paralelo a um
  lado, marca-o (confira a distância). Opcional: distribuir o erro (Bowditch). O 1.º vértice pode clicar-se num ponto ou
  vértice do mapa. Desenho tracejado por cima do mapa (o erro de fecho a vermelho); CSV e DXF; "Criar parcela" → parcela
  "Matrícula nº" com os vértices ligados aos existentes e aos pontos (até 2 cm) e os confrontantes de cada lado (a matrícula
  do confrontante é lida do nome, ex.: "Matrícula 4554 (…)"); Ctrl+Z desfaz. A tabela fica guardada no computador, por
  projeto. Ensaio real: matrícula 6.387 de Bueno Brandão (85 lados): fecho 0,3 mm, área 56.979,08 m² (registrada 5,6979 ha).
  **Fase 2**: *Encaixar no levantamento* — "Escolher pares": clica-se num vértice da matrícula e no ponto/vértice do
  levantamento que lhe corresponde, quantos pares se queira (Esc termina); 1 par desloca, 2 ou mais também rodam
  (Helmert por mínimos quadrados, escala livre opcional), com a rotação, a escala em ppm e o resíduo de cada par.
  *Só distâncias e área (lote de 4 lados)*: frente, lado, fundo, lado e a área registrada fixam os ângulos (há em geral
  duas formas: "Outra solução"); lados em curva com o raio (o lado é o desenvolvimento; + abaulado para fora), a área do
  segmento entra na conta e o arco desenha-se e vai para o DXF (na parcela fica a corda). O azimute da frente dá a
  orientação, que depois se acerta pelo encaixe. *Sistema da matrícula*: SIRGAS 2000, SAD69 ou Córrego Alegre (UTM
  18S–25S) → convertido no servidor para o do projeto (`/api/sigef/matricula/transformar`; parâmetros do PROJ, sem a
  grade do IBGE: 1–2 m). *Correção das direções* (°), somada a todos os azimutes: para rumos magnéticos (declinação na data
  menos a convergência meridiana). Áreas em alqueires (paulista, mineiro/goiano, baiano, do norte).
  **Fase 3**: *Ler PDF ou imagem…* (dentro de "Colar a descrição"): a certidão digitalizada vai ao servidor
  (`/api/sigef/matricula/ocr`, `matricula_ocr.py`): páginas do PDF em PNG (pypdfium2, também os cifrados sem
  palavra-passe de abertura; sem o PIL; onde não há o pypdfium2, como no Python do instalador 0.8.3, desenha-as o leitor
  de PDF do próprio Windows, Windows.Data.Pdf, a ler um pouco pior: 83 em vez de 92 pares no ensaio 6.387) → reconhecimento de texto do próprio Windows (Windows.Media.Ocr, pt-BR, por um
  PowerShell; nada a instalar) → linhas refeitas pelas caixas das palavras. As páginas com a tabela relêem-se a 225, 250
  e 275 ppp e vota-se lado a lado (`votarOcr`). `limparOcr` corrige o que o OCR troca nas tabelas: "°" lido como "0",
  "CF" ou "<", "S" por 5, "IO" por 10, a vírgula perdida (pelas casas das outras distâncias), linhas em falta na
  sequência P01…Pn (entram vazias). Leituras ambíguas (35° ou 350°, ou leituras que discordam) ficam a amarelo e
  "Escolher pelo fecho" escolhe a combinação com o menor erro de fecho (`resolverDuvidas`); o ilegível fica a vermelho.
  Ao clicar numa linha aparece por cima da tabela o recorte do original (a linha da página), para conferir.
  Lotes urbanos descritos por medidas ("mede 18,52 metros … de frente para …; 53,26 metros do lado direito …") passam
  sozinhos ao modo "lote de 4 lados", com os confrontantes e a área (`lerLote`; o lado "em curva" fica a pedir o raio).
  Ensaio 6.387 (10 páginas, 13 s): 85 lados, 65 ângulos e 84 distâncias certos à primeira — o OCR troca algarismos
  (2↔7, 5↔9) que só a conferência apanha. Mogi Guaçu 66.352: o lote sai completo (4 medidas, confrontantes e área).
  *Rumos magnéticos*: em "Sistema e correção das direções", a data da medição (dia/mês/ano, mês/ano ou ano) e
  "Calcular a correção" → declinação magnética no 1.º vértice pelo modelo IGRF-14 (`igrf.js`, coeficientes oficiais da
  IAGA em `igrf14coeffs.txt`, 1900–2030) menos a convergência meridiana do sistema do projeto (pela direção do norte da
  quadrícula, serve UTM e PT-TM06). Ex.: Bueno Brandão 1975 ≈ −16,6°, 2016 ≈ −21,4°. Não tem as anomalias locais.
- **Nota devolutiva** (botão "Nota devolutiva" na barra do mapa; `notas_geo.js` + `sigef_notas.js` + `sigef_notas.py`):
  a nota do cartório entra por PDF digitalizado ou foto (o mesmo OCR do Windows das matrículas) ou texto colado; o Vértice
  lê o cartório, o protocolo e a data e parte o texto nas exigências (marcas "1)", "1.", "1 -", "a)", "I -", "Item n",
  "Exigência n", só em sequência — "art. 213, 1)" no meio da frase não parte; sem números, a nota inteira é uma exigência).
  Cada exigência leva um tipo pelas palavras (anuência dos confrontantes, área divergente, memorial/planta, certificação,
  ART/TRT, CCIR/ITR/CAR, qualificação das partes, confrontantes, outros), uma situação (por fazer, respondida, não se
  aplica), a resposta e os anexos. "O que o projeto tem" mostra o que serve para responder: áreas das parcelas no SGL
  contra a registrada e a diferença; confrontantes com matrícula/CNS em falta e "Gerar documentos…"; pendências das
  parcelas e "Gerar memorial/planta"; a ART; a qualificação do proprietário. "Usar rascunho" põe um texto de resposta
  (pt-BR) com os dados do projeto, para editar. Prazo à mão, com os dias que faltam. "Gerar ofício de resposta": grava
  o SIGEF e faz o ofício (cabeçalho do ⚙ perfil, destinatário, referência, cada exigência com o atendimento, os anexos
  numerados, data e assinatura) em HTML, PDF e Word (`saidas/<id>/SIGEF/…_resposta_nota_<protocolo>`). As notas ficam no
  `sigef.json` (`notas`), com Ctrl+Z; o original da nota em `projetos/<id>/sigef_notas/`. Não interpreta a lei nem envia nada.
- **Desmembrar e Unir parcelas** (botões "Desmembrar" (D) e "Unir" (U) na barra do mapa; `parcela_divisao_geo.js` +
  `sigef_divisao.js`): **Desmembrar** a parcela escolhida "pela linha" (clicar no contorno, pontos no interior se
  quiser, e outra vez no contorno; a parte menor passa a parcela nova) ou "pela área" (hectares no SGL, com a divisa
  paralela a um lado clicado ou a partir de um ponto clicado no contorno, num vértice ou a meio de um lado, que passa
  a vértice novo; procura por bisseção). A caixa mostra as duas áreas
  antes de confirmar; escolhe-se nome e número da parcela nova, o tipo de limite da divisa (LA6 por omissão) e o tipo
  dos vértices novos (V). Os vértices novos nos lados entram também nas parcelas vizinhas que têm esse lado (com a
  altitude interpolada e o mesmo confrontante); os do interior têm a altitude interpolada ao longo da divisa. Nos
  lados da divisa, o confrontante de cada parte é a outra (criado se não existir). **Unir**: clicar numa parcela e
  depois na vizinha (têm de partilhar um troço contínuo de contorno); fica a primeira (nome, número, sentido), os
  vértices de dentro que não sejam usados e não tenham código saem (avisa dos que têm). Tudo com Ctrl+Z.
- **Desmembrar com uma linha do Gabinete**: no CAD do Gabinete, botão direito numa polilinha aberta → "Desmembrar
  no SIGEF com esta linha". Abre o SIGEF com o Desmembrar (pela linha) já preenchido: a parcela é a que a linha
  atravessa (se atravessar várias, a de mais linha por dentro; as do interior e a situação atual não contam); as pontas
  a menos de 1 m do contorno agarram-se a ele (e a um vértice a menos de 0,5 m), as que ficam por dentro esticam-se até
  10 m; os vértices da linha entre as duas passagens passam a vértices da divisa. O limite vem da camada (CERCA → LA1, MURO →
  LA2, ESTRADA → LA3, VALA → LA4, RIO → LN1, ...). Falta só conferir as áreas, o nome e clicar em Desmembrar (`porLinha` em `parcela_divisao_geo.js`;
  `desmembrarCom` em `topo_sigef.js`).
- **Em várias parcelas (loteamento)** (terceiro modo do Desmembrar; `emLotes` e `porTras` em
  `parcela_divisao_geo.js`): clicam-se as duas pontas da **frente** (o acesso das parcelas) no contorno; a frente é o
  troço do contorno entre elas (o mais curto; pode ter vários lados) e as parcelas contam-se a partir da 1.ª ponta.
  - **Cortes ao longo da frente:** N parcelas iguais (a área de cada uma arredonda ao m² e o resto fica na última) ou
    uma lista de áreas (uma por linha, m² ou ha; a última parcela é o que sobra). Cortes retos, perpendiculares à
    frente (à corda entre as pontas) ou paralelos a um lado clicado. A caixa mostra a área e a **testada** de cada
    parcela (aviso a laranja abaixo da testada mínima, se escrita) e o mapa os cortes a tracejado. Os nomes e números
    seguem a sequência do 1.º ("Lote 7", "007" → "Lote 8", "008"); a última (o resto) também, ou fica com o nome
    da parcela de origem. Erros claros quando a frente não chega para as áreas ou a parcela se estende para trás do
    início da frente.
  - **A partir de um ponto de trás:** a área da parcela nova e um clique no contorno, atrás; a divisa sai dele e
    acaba no ponto da frente que dá a área. Ao confirmar, a caixa continua: a frente passa a começar no fim desta
    parcela, o nome avança e falta só clicar o ponto de trás da seguinte (Esc termina).
  - Na divisa, o confrontante de cada parcela é a parcela do lado; a situação atual guarda-se uma vez, com todas as
    partes; tudo num só Ctrl+Z.
- **Situação atual × pretendida** (desmembramento): ao desmembrar, "Guardar a parcela de agora como situação atual"
  (marcado por omissão) guarda a parcela como estava, com o nome "<nome> – situação atual" (`atual: true`,
  `partes: [ids]`), antes das partes; desmembrar outra vez uma parte junta a parte nova à mesma situação atual. No
  mapa é só um contorno tracejado (os cliques escolhem as partes; escolhe-se pela lista, onde as partes aparecem
  por baixo com ↳); não se desmembra nem se une. **Não entra nas saídas de "todas as parcelas"** (planilha,
  memoriais, plantas, layouts, SIG-RI, "Todas" nos documentos, Enviar para o Gabinete); entra quando é escolhida.
  No painel dela, **"Planta atual × pretendida"** escolhe-a com as partes e "todas numa só folha": a planta desenha
  as partes (o contorno é o mesmo da situação atual), com o quadro de coordenadas de cada uma e o da situação atual,
  e o quadro de áreas "situação atual × pretendida" (a situação atual e as partes, total da pretendida).
- **Editar a parcela** ("Editar vértices" no painel da parcela, ou E): arrastar um vértice — agarra a um vértice de
  outra parcela (esta passa a usá-lo), a um ponto do levantamento (fica com a altitude e, se o nome for um código, o
  código) ou a um vértice certificado; Alt = livre. O ＋ no meio de cada lado acrescenta um vértice (o lado partido
  fica com o mesmo confrontante e limite). Delete ou "Tirar o vértice" tira o escolhido (mínimo 3). Um vértice
  partilhado move-se em todas as parcelas. Tudo com Ctrl+Z; Esc, "Concluir edição" ou clicar fora sai.
- **Vértices:** tipo (M, P, V), método de posicionamento (PG1–PG9, PT1–PT8, PA1–PA3, PS1–PS4, PB1–PB2, como na planilha),
  σ latitude, longitude e altitude, latitude/longitude SIRGAS 2000 (EPSG 4674, pelo servidor) e altitude. Avisos: sem
  código, sem método, sigmas em falta, e a validação da planilha oficial (folha "parametros_vertice_validacao"): a
  combinação método + tipo de vértice + tipo de limite tem de existir e a precisão horizontal (√(σlat²+σlon²)) não pode
  passar a máxima; num vértice entre dois limites vale a mais exigente; PS1–PS4 não podem ir com LA1. "Mudar todos os vértices" aplica
  tipo, método e sigmas de uma vez. "Atribuir códigos" pede confirmação e grava logo o imóvel.
- **Documentos** (secção no painel da esquerda; `sigef_documentos.js` + `sigef_documentos.py`): requerimentos e
  declarações a partir de **modelos Word** (.docx com campos `{{proprietario.nome}}`, `{{area}}`, `{{rt.registro}}`,
  `{{data_extenso}}`…; a lista completa está no diálogo). Os modelos ficam em `%APPDATA%\Vertice\modelos_documentos\`
  (editam-se no Word; podem acrescentar-se outros). Vêm 5, feitos a partir dos do escritório: requerimento de
  georreferenciamento, de retificação de área, declaração de responsabilidade, de confrontação pública e de aumento ou
  diminuição de área. Os dados que só os documentos pedem ficam em `imovel.doc` (tipo, finalidade, área registrada,
  rua, bairro, valor, confinante público, RG/estado civil/profissão/filiação/residência do proprietário); o
  responsável técnico vem do ⚙ perfil (agora também CPF, RG, nacionalidade, endereço e cidade da assinatura). A área
  sai em ha no rural e m² no urbano; AUMENTO/DIMINUIÇÃO e a diferença calculam-se com a área registrada (que se
  lê mesmo com a unidade escrita, p. ex. "05,6979ha"). Na janela
  "Gerar documentos", ao marcar os modelos, aparecem logo os **campos que faltam preencher** nesses modelos (ex.: área
  registrada, título do RT) com uma caixa para cada: o que se escreve fica salvo no imóvel, nos dados para documentos
  ou no ⚙ perfil (os do RT e da empresa) antes de gerar. A troca é
  feita no parágrafo inteiro (aguenta campos que o Word partiu) e mantém a formatação. Saem em
  `<saídas>\SIGEF\Documentos\` (.docx e, se pedido, PDF pelo Word instalado, via PowerShell); os campos vazios ficam
  `[entre colchetes]` e são listados. Na "Parcela" da janela escolhe-se uma parcela, **as escolhidas** (Ctrl + clique)
  ou **todas**: com várias sai um conjunto de documentos por parcela, com o nome dela no arquivo.
- **Municípios** (caixa na barra do mapa; `sigef_municipios.js` + `sigef_municipios.py`): divisas e nomes dos
  municípios à volta da vista, das malhas do **IBGE** (qualidade máxima; referência cartográfica, não é a divisa legal).
  Baixa-se uma vez por UF (MG: 9 MB, ~1 s) e fica em `%APPDATA%\Vertice\ibge\` (renova-se ao fim de 180 dias); apanha
  os municípios vizinhos de outras UF. O servidor devolve-as já no sistema do projeto; não aparece com a vista acima de 300 km.
- **CNS do cartório por pesquisa** (🔍 ao lado de cada campo "CNS do cartório": imóvel e confrontantes;
  `sigef_cartorios.js` + `sigef_cartorios.py`): lista de serventias do **Justiça Aberta (CNJ)**, filtrada por município,
  nome ou CNS e, por omissão, só Registro de Imóveis; "Usar" preenche o CNS (04.729-0). UF e município vêm do campo
  Município(s) do imóvel. A API do CNJ só pesquisa pelo nome do cartório, por isso baixa-se a lista da UF inteira uma
  vez (MG: ~1 min) e guarda-se em `%APPDATA%\Vertice\cartorios\<UF>.json` (renova-se ao fim de 60 dias ou no link
  "Baixar de novo"). Um CNS sozinho confere-se diretamente. A API não é documentada pelo CNJ: se mudar, escreve-se à mão.
- **Importar sigmas** (painel do imóvel, `sigef_sigmas.js`): CSV/TXT do relatório GNSS ou da poligonal, separado por
  ; , tab ou espaços, com ou sem cabeçalho. Adivinha as colunas (nome, E, N, σN/σlat, σE/σlon, σh; "RMS", "desvio",
  "precisão"…) e a unidade (m, cm, mm), e mostra-as para conferir. Cada linha liga ao ponto pelo nome (número ou
  descrição) e, se não bater (pontos renomeados), ao ponto mais próximo até à tolerância (0,10 m por omissão). Os
  sigmas ficam no imóvel (`sigmas_pontos` no `sigef.json`): os vértices que já existem nesses pontos recebem-nos
  logo (substituir ou só preencher os que faltam) e os criados depois também. Não mexe nos pontos do projeto.
- **Importar pontos…** (ao lado; o mesmo `sigef_sigmas.js` em modo "pontos"): o mesmo tipo de arquivo, com nome, E,
  N, **H** e, se houver, as precisões. As linhas que ligam a um ponto do projeto (nome ou posição) só recebem os
  sigmas; as outras viram **pontos novos** no projeto (`pontos/adicionar`; o nome vira o número do ponto, ou a
  descrição com o número seguinte livre; origem/código opcional), com os sigmas já na tabela do SIGEF. Sem H não entram.
- **Confrontantes e tipo de limite** (por lado, do vértice para o seguinte, como as linhas da folha "perimetro"):
  ferramenta **Confrontante** (C) — clicar no vértice onde começa a divisa e no vértice onde acaba (sentido horário; o
  mesmo vértice duas vezes = só o lado que parte dele ou o perímetro todo; em "Lados a mudar" escolhe-se, também para
  quem clicou no sentido contrário) e escolher ou criar o confrontante (descritivo, CNS, matrícula) e o tipo de
  limite (LA1–LA7, LN1–LN6). Os confrontantes são uma lista do imóvel: ao pôr outro nome num que está noutros
  lados, só mudam os lados escolhidos (nasce um confrontante novo), salvo se se marcar "Mudar também nos outros lados"
  (já marcado ao completar CNS, matrícula ou CPF, e ao abrir pela lista do painel). A janela avisa quais os confrontantes
  que os lados perdem. Os que ficam sem lados saem sozinhos; a cor dos outros não muda. Na tabela da parcela cada lado tem o limite e o confrontante (para acertos). No mapa, cada
  divisa com a cor do confrontante (tracejada nos limites naturais) e o nome, a matrícula e o limite por fora.
  A parcela tem também número ("001") e lado (Externo).
- **Cálculos (SGL):** geodésicas → geocêntricas → plano topográfico local com origem no centro dos vértices (média de
  latitude, longitude e altitude); área, perímetro, azimutes e distâncias nesse plano. Mostra também a área no plano do
  projeto (UTM) para comparar. O inverso geodésico (Vincenty) fica calculado em `sigef_geo.js`.
- **Parcelas já certificadas:** **"Baixar do INCRA"** vai buscá-las ao WFS do GeoPortal do INCRA
  (`geoportal.incra.gov.br/geoserver/wfs`, camada `geonode:sigef_geo`, só o SIGEF; GeoJSON pedido com a caixa do
  levantamento + 5 km em SIRGAS 2000). Também se pode importar um ficheiro (.shp, .zip, KML/KMZ, GeoJSON, GeoPackage)
  do GeoPortal ou do SIGEF. Em ambos ficam só as que estão a menos de 5 km dos pontos (máx. 20 000). Clicar numa
  mostra os atributos (situação, matrícula, CNS, código do imóvel, área...). O Acervo Fundiário e
  `certificacao.incra.gov.br` saíram do ar em nov. 2026; o SNCI (certificações antigas) não está no GeoPortal.
- **Pesquisa no INCRA** (caixa no canto do mapa, `sigef_incra.js` / `sigef_incra.py`): código do imóvel (SNCR, 13
  algarismos), código da parcela (o da certificação), matrícula (em todo o Brasil), parte do nome do imóvel ou
  "lat, lon". Lista com município (IBGE), área, matrícula, SNCR e situação; ao escolher, o mapa vai lá e baixa as
  certificadas a 1 km. **Funciona sem pontos nem parcelas**: num projeto vazio com um sistema que não é do Brasil, o
  sistema passa sozinho para o SIRGAS 2000 / UTM do sítio (avisa). **"Certificadas nesta área"** baixa as da vista
  (até ~50 km de lado) e junta-as às que já lá estão (pelo `parcela_codigo`; guarda o que se leu dos memoriais).
- **Satélite** (caixa ao lado de "Certificadas"): mosaicos da Esri no sistema do projeto, com os polinómios de
  `/api/plano/geo` (os mesmos do fundo da Fotogrametria), um pouco escurecidos; crédito no rodapé.
- **Vértices das parcelas vizinhas:** o WFS só tem o polígono, mas as coordenadas são as do memorial certificado, pela
  mesma ordem (conferido: 1 mm). Ao desenhar uma parcela, os vértices das certificadas **encaixam no clique** (ficam
  com `certificado` = código da parcela). No painel da certificada:
  - **"Ler memorial (PDF)…"**: o memorial descritivo que o SIGEF gera (a consulta pede login gov.br) dá os **códigos e
    as altitudes**; liga-se à parcela pelo código da certificação (se não estiver no projeto, vai buscá-la ao INCRA) e
    emparelha os vértices pelas coordenadas (avisa se a diferença passar de 1 cm). Leitor de PDF mínimo, sem
    bibliotecas (o SIGEF gera-os com o ReportLab e letras normais).
  - **"Puxar do SIGEF"** (o melhor): os CSV de **Vértices** e **Limites** que o SIGEF exporta de cada parcela trazem
    código, **método, tipo, sigmas**, altitude, e por lado o **tipo de limite e o confrontante**. O SIGEF pede um
    CAPTCHA em cada consulta (só a pessoa o resolve) e recusa pedidos diretos (firewall), por isso **"Abrir o SIGEF…"**
    abre-o numa janela do programa (pywebview); depois de uma consulta qualquer lá, a sessão dessa janela deixa
    exportar qualquer parcela e o Vértice pede os CSV de dentro dela (`evaluate_js` com `fetch` de
    `/geo/exportar/{vertice|limite}/csv/<parcela_codigo>/`). Se a sessão já não serve (ou não há janela), o
    **"Puxar do SIGEF"** abre a Consulta de Parcelas **já com o código da parcela preenchido** e uma faixa a pedir o
    CAPTCHA; quando o hCaptcha fica resolvido (pela pessoa), a pesquisa segue sozinha e, ao carregarem os resultados,
    os dados vêm para o Vértice (a página segue o pedido em `/sigef-estado`; desiste ao fim de 15 min). Um pedido por
    parcela, só quando se carrega no botão. Fora do programa (navegador) explica o caminho manual.
  - **Sessão guardada:** a janela do programa já não abre em modo privado (`janela.py`: `private_mode=False`,
    `storage_path=%APPDATA%\Vertice\navegador`): o login gov.br (botão "Abrir o SIGEF…" → Entrar) e a sessão do
    SIGEF ficam de um arranque para o outro. Efeito lateral: as preferências das páginas guardadas no navegador
    (localStorage, ex.: o que se mostra no mapa do SIGEF, o satélite) também passam a ficar guardadas.
  - **"Importar CSV do SIGEF…"**: os mesmos CSV baixados à mão (escolher os dois de uma vez; ambos chamam-se
    `exportacao.csv`, reconhecem-se pelo cabeçalho).
  - A pesquisa aceita também o **link da parcela** no SIGEF (…`/geo/parcela/detalhe/<código>/`).
  - Num projeto vazio, ler um memorial ou CSV também passa o sistema para o UTM do sítio.
  - Ao encaixar num vértice certificado (ou num ponto que é um), o vértice vem com código, tipo, método, sigmas e
    altitude do SIGEF.
  - **"Juntar aos pontos"**: os vértices passam a pontos do projeto (origem INCRA, uma fonte própria), com o código
    como número e a altitude do memorial; sem memorial: `INCRA-1`, `INCRA-2`… e Z=0 (a descrição di-lo). Não repete
    pontos que já existem no mesmo sítio. Um ponto com número que é um código válido dá o vértice já com esse código.
  - **"Usar como confrontante"** (e proposto logo a seguir ao "Puxar do SIGEF", se a parcela confronta com o imóvel e
    ainda há lados sem confrontante): encontra os lados das parcelas do imóvel que seguem a divisa da certificada (as
    duas pontas e o meio do lado em cima do anel dela, até 5 cm) e põe-lhes o confrontante, com CNS e matrícula do
    INCRA e o descritivo = nome da área (o INCRA não publica o proprietário; edita-se na janela). Reaproveita o
    confrontante que já tenha a mesma matrícula e CNS. Com os dados do SIGEF puxados, também o tipo de limite do lado
    do vizinho. Os lados que já têm outro confrontante só mudam com a opção "Substituir também"; Ctrl+Z desfaz.
- Desfazer/refazer (Ctrl+Z / Ctrl+Y), Salvar (Ctrl+S), aviso ao sair com alterações por salvar.
- **Conferido com um memorial real** (2,0931 ha, 805,89 m): a área e o perímetro no SGL dão iguais; os azimutes do
  memorial são truncados ao minuto (31 de 31 iguais).
- **Escolher várias parcelas (Ctrl)**: Ctrl + clique numa parcela, no mapa ou na lista, junta-a ou tira-a da escolha
  (ficam todas realçadas; o clique simples volta a escolher só uma). Nas Saídas, **"Gerar para"**: todas as parcelas
  (por omissão) ou as escolhidas; passa a "as escolhidas" ao usar o Ctrl e volta a "todas" com um clique simples. Vale
  para Gerar tudo, Só a planilha, Só a planta, SIG-RI e Planta em layout (antes estes dois usavam a parcela
  selecionada). A planilha só com uma parte das parcelas chama-se `<imóvel>_parcelas_1_3_SIGEF.ods` (as posições na
  lista); os memoriais e as plantas mantêm os nomes de sempre; os avisos das outras parcelas não aparecem.
- **Várias parcelas numa só planta** (Saídas → "Plantas: todas numa só folha"; vale para Só a planta, Gerar tudo e
  Planta em layout; `sigef_planta.juntar_parcelas`): as parcelas da saída (todas ou as escolhidas) desenhadas juntas,
  cada uma com o fundo, os limites, os vértices, os códigos e os confrontantes, e o nome e a área por dentro; as
  divisas e os vértices comuns desenham-se uma vez e os confrontantes das divisas entre elas não se escrevem. Um quadro
  de coordenadas por parcela (os baixos empilham-se em colunas) e um **quadro de áreas** (área e perímetro de cada uma
  e o total); a área no carimbo é o total, os confrontantes e a legenda juntam os de todas, a planta de situação
  mostra o contorno de cada uma. A folha e a escala escolhem-se como na planta de uma parcela (que fica igual: conferido
  entidade a entidade). Arquivo `<imóvel>_conjunto_planta.dxf` (todas) ou `<imóvel>_parcelas_1_3_planta.dxf`; o
  layout guarda as parcelas (`origem.parcelas`) e atualiza-se como os outros (no SIGEF, com a mesma escolha, ou na
  página Layout).
- **Saídas** (`sigef_saidas.py`; para `<saídas do projeto>\SIGEF\`; grava o imóvel antes):
  - **Planilha .ods:** cópia preenchida do modelo oficial (`app\sigef_modelo\sigef_planilha_modelo_1.4_rc5.ods`):
    folha "identificacao" e uma "perimetro_N" por parcela (vértice, longitude/latitude em GMS "46 38 19,980 W", sigmas
    com 2 casas como pede o modelo, altitude, método, tipo de limite, CNS, matrícula, descritivo). Conferida com a
    planilha real do exemplo. Avisa o que falta (códigos, métodos, limites, confrontantes, altitudes). O CPF/CNPJ e o
    número da parcela são campos de formulário com máscara por cima da célula: preenchem-se a célula e o campo (com a
    máscara de CNPJ quando tem 14 algarismos), senão a planilha mostrava-os vazios.
  - **KML** (botão "KML" nas saídas; `kml.exportar_sigef`): as parcelas (todas ou as escolhidas) com os vértices e as divisas
    por confrontante, em `<saídas>\SIGEF\`. O KML da página Projeto também as leva, tal como o desenho do
    Gabinete (linhas, textos, blocos, parcelas e cotas, uma pasta por camada; e os DXF de referência à vista). No Gabinete,
    "Exportar KML" (CAD e Saídas) grava primeiro e faz o mesmo ficheiro. Sem nada para exportar, dá erro em
    vez de gravar um ficheiro vazio.
  - **SIG-RI** (botão "SIG-RI" nas saídas; `sigef_sigri.py`): o polígono da parcela escolhida (ou de todas) para o
    Mapa do Registro de Imóveis do ONR, como pede o manual "Mapa 2 – Profissional Técnico" v1.0 (16/11/2026, o novo
    site): só **shapefile** (.shp, .shx, .dbf, .prj com o mesmo nome), em SIRGAS 2000 com as coordenadas em graus
    decimais (EPSG 4674; nada de UTM), e cada um também num **.zip** (o Mapa aceita os 4 arquivos ou o .zip). O
    polígono leva a **altitude** (Z) quando todos os vértices a têm: assim o Mapa calcula a área no SGL, como o INCRA,
    e bate com a do memorial (tolerância de 0,1 %); vértices sem altitude → polígono 2D e aviso. No .dbf, parcela,
    denominação, matrícula, código INCRA e área em ha (o manual não pede campos). Em `<saídas>\SIGEF\SIG-RI\`, com
    a data e a hora no nome. No Mapa: Gerenciador de Imóveis → + Imóvel → Upload de arquivo, com o cartório e o número
    do protocolo. O texto "longitude, latitude" do SIG-RI antigo (manual V 1.3) já não se gera: o Mapa novo não o aceita.
  - **Memorial descritivo:** um por parcela, em HTML e PDF (Edge/Chrome sem janela), como o memorial do exemplo:
    imóvel, município, comarca, matrícula, área, perímetro, proprietários, "Inicia-se a descrição…", "deste segue
    confrontando com (CNS | Mat. | nome)" quando o confrontante muda, azimutes truncados ao minuto, o fecho sobre o
    SIRGAS2000/SGL, data e assinatura. Gerado a partir do exemplo, o texto sai igual ao original.
    No fim, as linhas de assinatura do responsável técnico, do(s) proprietário(s) (com CPF) e dos confrontantes da
    parcela que têm CPF/CNPJ ou matrícula (duas colunas). Sai também em **.docx** (o Word instalado abre o HTML e
    grava-o: cabeçalho, dados e assinaturas em tabelas para ficarem iguais ao PDF), para pequenas alterações.
- **Configurações dos relatórios** (botão ⚙ na barra de cima, em todas as páginas; `perfil.js` + `perfil.py`):
  responsável técnico (nome, título, registo) e empresa (nome, morada, telefone, email, site, logotipo). Tudo em
  branco por omissão; fica em `%APPDATA%\Vertice\perfil.json` (não vai no instalador). Usado no cabeçalho e na
  assinatura do memorial; serve para outros relatórios.
  - **Vários perfis** (outros profissionais no mesmo computador, trabalhos para terceiros): lista no topo da janela
    com **Novo** (em branco), **Duplicar** (cópia, com o logotipo) e **Apagar**; cada perfil tem o seu responsável,
    empresa, logotipo e **código de credenciado no INCRA**. O escolhido fica ativo em todo o programa (relatórios e
    códigos dos vértices do SIGEF) até se escolher outro; com mais de um, o nome dele aparece ao lado do ⚙. Ao trocar
    com alterações por gravar, pergunta se as grava. O `perfil.json` antigo passou a ser o 1.º perfil, com o código
    que estava no credenciado do SIGEF.
  - **Planta (DXF)** (`sigef_planta.py`): uma por parcela, à escala, no espaço do modelo em coordenadas reais com a
    folha desenhada à volta (para acabar no ZWCAD), arrumada como a **planta topográfica georreferenciada do
    escritório** (modelo do escritório). Zona do desenho: imóvel com fundo cinzento e uma camada por tipo de limite, vértices M/P/V
    e códigos, confrontantes por fora (nome, CPF, matrícula), tracejado de **mudança de confrontação**, **servidões** a
    vermelho com os pontos E e o rótulo "SERVIDÃO DE PASSAGEM", **quadrícula** E/N com as coordenadas, **rosa dos
    ventos**, escala gráfica, nota técnica, e as **tabelas** (MEMORIAL DESCRITIVO do imóvel e SERVIDÃO DE PASSAGEM: De,
    latitude, longitude, altitude, Para, azimute, distância, área SGL e perímetro) num canto onde não tapam o imóvel
    (a do imóvel parte-se em colunas se for muito alta). Coluna da direita: **planta de situação** (mosaicos da Esri
    com o contorno a amarelo; sem internet fica a caixa vazia), **CONFRONTANTES** (declaração e assinaturas em duas
    colunas), título "PLANTA TOPOGRÁFICA GEORREFERENCIADA" e folha, localização, origem (matrícula), data,
    desenhista/projetista, área, escala, sistema de coordenadas e ART, **responsável técnico** e **proprietário(s)**
    (declarações e assinaturas), **LEGENDA** (só o que aparece) e logotipo. Margem esquerda: empresa e morada, ao alto.
    Os textos crescem com a folha (A1 = como o modelo). Folha e escala automáticas (a menor folha onde a coluna e as
    tabelas cabem; a menor escala da lista fina — 1:2750 incluída — em que o imóvel não toca nas tabelas nem na rosa)
    ou escolhidas nas Saídas, onde também ficam o desenhista/projetista e a nota técnica ("-" = sem nota).
    **Códigos dos vértices** (`posicionar_rotulos`): altura escolhida nas Saídas ("Texto dos vértices", 1,5 mm por
    omissão) e rótulo completo ou curto (`P-00181`; o quadro leva sempre o completo). Cada código procura um sítio livre
    à volta do vértice (bissetriz para fora e depois outras direções, cada vez mais longe), sem tocar noutro código nem
    num símbolo e evitando as divisas; se fica longe, leva uma linha de chamada (camada `SIGEF_CODIGOS_CHAMADA`). Os
    nomes dos confrontantes afastam-se da divisa até não taparem códigos. Os que não têm sítio livre vão nos avisos.
  - **Planta (PDF)** (`sigef_planta_pdf.py`): a mesma folha, desenhada em SVG a partir do DXF acabado de montar (cores e
    tipos de linha das camadas, como numa impressão do CAD) e impressa pelo Edge/Chrome com a página do tamanho da folha.
    Sai com o DXF ("Gerar tudo" e "Só a planta").
  - Campos só para a planta: CPF/CNPJ do confrontante (janela do Confrontante), descrição do projeto, local e ART (Imóvel).
- **Por fazer:** imagem de localização; declinação magnética; afastar rótulos que se sobrepõem; memorial em formato
  editável (.docx/.odt).

## Como está montado

- **Arranque:** `janela.py` (pywebview) abre o servidor Python (`servidor.py`, ThreadingHTTPServer, rota `/api/info` com o nome e a versão) e as páginas HTML/JS.
- **Python:** PDAL, numpy, scipy, **ezdxf**, **gdal**.
- **Visualizador 3D:** Potree 1.8.
- **Interface:** escura (`#1c2126`, `#242a30`, `#12161a`), destaque `#f2c200`, Segoe UI; `estilo.css` e `janelas.css`. Na Superfície, ferramentas à esquerda e gestores numa barra à direita.
- **Barra de cima** (`barra.js`, igual em todas as páginas, pela ordem do trabalho): **Início · Projeto · Visualizador ·
  Gabinete · Fotogrametria · Voos · Biblioteca**, mais o ⓘ Sobre ao lado do nome. **"Gabinete"** é a página de
  trabalho (`topo.html`; antes "Superfície", que é só uma das funções dela): o trabalho de gabinete depois do campo. O projeto (ou a nuvem) aberto
  passa de página em página: vem do endereço (`?projeto=` / `?nuvem=`) e, nas páginas sem ele (Início, Voos,
  Biblioteca), lembra-se o último da sessão (confirmado na lista de projetos; o nome aparece nas dicas). Sem
  projeto, Projeto e Fotogrametria (e o Visualizador, sem projeto nem nuvem) ficam **cinzentos** com a explicação,
  em vez de desaparecerem. As páginas ainda podem acertar os links pelos ids `aba-…` (p. ex. a Superfície com `sup`).
- **Menu "Saídas"** (`saidas.js`, na barra de cima da Superfície, do Visualizador e do Projeto): todas as exportações
  da página num só sítio, por grupos (na Superfície: planta DXF, LandXML, relatório; CAD e parcelas; perfil aberto;
  obra — estrada, implantação, mapa de volumes, rotunda, ligação, superfície da obra; drenagem). Cada saída abre o
  painel onde vive o botão e carrega nele (o código das exportações não muda; os botões continuam nos painéis). As que
  ainda não se podem usar aparecem cinzentas com o que falta (p. ex. "Abra uma estrada (Obra)"). O antigo botão
  "Exportar DXF" da barra da Superfície passou a ser "Planta (DXF)", no menu.
- **Janela "Sobre"** (`sobre.js`): abre sozinha só na **primeira vez** que se usa o programa (marcado no
  `config.json` do servidor, `sobre_visto`, porque o armazenamento da janela não dura entre arranques) e depois
  pelo ⓘ. Os contactos (email, site, YouTube) preenchem-se em `CONTACTO`, no topo do `sobre.js`; vazios não aparecem.
- **Testes automáticos** (`testes/`, ver `testes/LEIAME.md`): `testes\correr.bat` (ou `python testes\correr.py`,
  `--rapido` sem o browser) corre a geometria (`node --test`), as saídas do SIGEF e a gravação da obra (unittest) e
  fluxos na interface (Playwright com o Edge do Windows). Tudo numa cópia temporária do programa, com projetos de
  ensaio inventados e o `%APPDATA%` desviado: os dados reais e os contadores do SIGEF nunca são tocados. Correr antes
  de cada commit; quando se corrige um erro, acrescentar o teste que o teria apanhado. Mudanças de interface novas
  continuam a ver-se também à mão no browser.

## Dados de um projeto (`projetos\<id>\`)

| Ficheiro | Conteúdo |
|---|---|
| `projeto.json` | nome, nuvens, camadas, **EPSG** (sem ele, PT-TM06; ver "Sistema de coordenadas" abaixo) |
| `pontos.json` | **base de pontos única**: pickados, importados de CSV e digitados (`fonte` = `manual`). Cópia `.bak` a cada gravação |
| `grupos.json` | grupos de pontos (condições, cor, prioridade, estilos) |
| `superficies\indice.json` + `<id>.json` | as superfícies (uma em edição, uma "terreno"); as apagadas vão para `_apagadas\` |
| `obra.json` | estradas, rotundas, ligações, perfis, polígono dos volumes e **`desenho`**: linhas CAD, camadas, blocos e inserções, textos, parcelas, cotas |
| `registo.json` | registo das nuvens: matriz de cada nuvem, pontos de ligação e modo do ajuste (separador Registo) |
| `trajetorias.json` | Registo › Trajetória: por leitura, os alvos marcados, o modo, os pontos da estação, o modelo calculado, a nuvem corrigida e o relatório |
| `gnss\\gnss.json` + `gnss\\brutos\\` | separador GNSS: sessões (cabeçalho do RINEX, estações marcadas, descargas) e as cópias dos RINEX importados |
| `sigef.json` | separador SIGEF: dados do imóvel, vértices (código, tipo, método, sigmas) e parcelas |
| `sigef_certificadas.json` | parcelas já certificadas importadas (só as perto do levantamento), no sistema do projeto |
| `referencias\` | memória das referências do Gabinete (PNG das imagens/PDF e leitura dos DXF); refaz-se sozinha a partir dos ficheiros originais |
| `_copias\AAAA-MM-DD_HH-MM-SS\` | **cópias de segurança** dos ficheiros acima (as nuvens não) |

- Um projeto **sem superfície abre sempre direto no desenho** (pontos, grupos, CAD, perfis, obra); a superfície cria-se
  depois no separador Superfícies ("Nova superfície", que mostra o ecrã de escolher os pontos, ou "Importar LandXML…").
- Pode apagar-se **a última superfície** (vai para `_apagadas\`, como as outras): o projeto fica sem superfície; os
  pontos, o desenho CAD e a obra ficam. Antes de apagar a que está em edição grava-se o que estiver pendente.
- **Obra sem terreno** (`topo_sem_terreno.js`): sem superfície marcada como terreno (ou vazia), o painel Obra mostra
  um aviso (taludes, transversais com o terreno, volumes da estrada e cotas da drenagem pelo terreno ficam de fora) e
  os botões que precisam dele ficam desligados ("Rasante pelo terreno" e "Ajustar ao terreno" das rotundas). Eixo,
  rasante, secção, rotundas, ligações e drenagem continuam a funcionar em planta e perfil.
- A página só começa a carregar depois de todos os scripts estarem prontos (evita módulos sem os seus dados).
- **Cópias de segurança automáticas** (`copias.py`, chamado nas duas funções de gravação: `projeto_dados._gravar_json` e `topo_api.gravar_json`):
  - antes de gravar, se a última cópia tiver mais de 20 minutos, guarda-se uma cópia do projeto;
  - ficam as 12 mais recentes e uma por dia nos últimos 30 dias; as manuais ficam à parte (até 20);
  - na Superfície, clicar no **"Guardado às…"** abre a lista: fazer uma cópia agora ou repor (repor faz antes uma cópia "antes de repor").

### Sistema de coordenadas do projeto (`sistemas_coord.js`)
- Diz em que sistema estão as coordenadas dos pontos (não converte nada). Usam-no o KML, o SIGEF, a imagem de satélite
  (Gabinete e SIGEF) e os planos de voo. Sem sistema indicado, o programa usa PT-TM06 (EPSG 3763) e avisa.
- Escolhe-se ao criar ou editar o projeto (Início), na página Projeto (separador Google Earth) e no SIGEF (painel do
  imóvel; a página recarrega). Lista comum: Portugal, Brasil SIRGAS 2000 (UTM 18S–25S, 18N–22N, Policônica),
  SAD 69 (UTM 18S–25S) e WGS84 UTM sul, ou "Outro EPSG". O servidor valida com o GDAL (`epsg_projeto_valido`): só
  sistemas projetados; vazio volta a "não indicado".
- As parcelas certificadas já puxadas guardam o EPSG de então; se o sistema do projeto mudar, passam para o novo ao ler
  (`_certificadas_no_sistema_atual` em `sigef.py`).

## Página Layout (`layout.html`, `layout.js`, `layout.py`)

Layouts de impressão do projeto (separador **Layout** na barra de cima). Cada layout é uma folha (A4–A0, ao alto ou ao
baixo) com elementos em mm de papel: linhas e polígonos (cor, espessura, tracejado, preenchimento), círculos, textos
(altura, negrito, alinhamento, rotação, cor, partir em linhas a uma largura) e imagens. Ficam em
`<projeto>\layouts\<id>.json` (apagar move para `layouts\_apagados`).
- **Escolher:** clique escolhe o grupo todo (tabela, caixa do carimbo, quadrícula…), **Alt**+clique só a peça,
  **Shift**+clique junta, arrastar no vazio escolhe o que fica dentro. **Bloquear** (a moldura vem bloqueada).
- **Mover:** arrastar (passos de 0,5 mm; Alt livre) ou setas (0,5 mm; Shift 5 mm). **Escalar:** os cantos da seleção
  (os textos crescem com ela) ou **Tamanho (%)** no painel (a partir do centro ou de um canto; numa vista muda a
  moldura). **A−/A+** e **Altura** mudam todos os textos escolhidos de uma vez.
- **Trocar a folha ou a orientação:** se houver elementos, pergunta se o conteúdo se ajusta à folha nova (reduz ou
  amplia tudo na mesma proporção, ao centro); as vistas mudam a escala na mesma proporção e os textos que são só uma
  escala ("1 / 2000") acompanham.
- **Acrescentar:** texto (T), retângulo (R), linha (L; Enter acaba), imagem. Duplicar (Ctrl+D), apagar, para a
  frente/trás, agrupar (Ctrl+G) e desagrupar (Ctrl+Shift+G). Ctrl+Z/Ctrl+Y; grava sozinho.
- **Vista:** roda do rato (zoom), botão do meio ou Espaço+arrastar (mover), F ajusta a folha.
- **Saídas** (`<saídas>\Layouts\`): **PDF** (o SVG da página impresso pelo Edge/Chrome, igual ao que se vê) e **DXF**
  (folha em mm, 1:1, y para cima; textos VERTICE/VERTICE_N, imagens ao lado).
- **Vistas do Gabinete** (elemento "vista"; no Gabinete, CAD → "Enviar para layout…", `topo_layout.js`): uma moldura
  com escala (1:N) e centro (E, N) que mostra o desenho CAD do Gabinete **sempre atual** (lê o desenho gravado, com os
  blocos explodidos; `/api/layout/modelo`), cortado pela moldura: linhas com a cor e o tipo da camada (as muito claras
  passam a preto), hatches, textos (altura em mm de papel) e, se pedido, os pontos e os números. No Gabinete escolhe-se
  a zona (a vista do ecrã ou o que está escolhido no CAD), o layout (novo, a ocupar a folha, ou um que já existe, ao
  centro), a escala (automática redonda ou escrita) e os pontos; vão as camadas visíveis. No layout: escala, centro,
  camadas, pontos, números, moldura, "Enquadrar o desenho" e "Atualizar o desenho"; **Ctrl+arrastar** dentro da vista
  mexe no desenho, **Ctrl+roda** muda a escala; os cantos mudam o tamanho da moldura (a escala fica). No DXF, as
  linhas vêm cortadas pela moldura em camadas `VISTA_<camada>`.
- **Vistas do SIGEF** (botão "Vista do SIGEF" em Acrescentar; também há "Vista do Gabinete"): o mesmo elemento vista com
  `fonte: "sigef"`, que mostra o desenho do SIGEF **sempre atual** (parcelas, vértices com os códigos, confrontantes,
  servidões — o mesmo que vai para o Gabinete, `sigef_gabinete.desenho`); os rótulos arrumam-se para a escala da vista
  (`/api/layout/modelo?fonte=sigef&escala=N`). Entra a 60% da folha, ao centro, já enquadrada.
- **Planta do SIGEF em layout** (SIGEF → Saídas → "Planta em layout"; `sigef_saidas.planta_layout` +
  `sigef_planta_pdf.elementos_da_folha`): a planta da parcela escolhida (ou de todas) passa a layout, com os mesmos
  desenhos da planta em PDF e agrupada por blocos (desenho, cada tabela, cada caixa da coluna, quadrícula, rosa dos
  ventos, escala); as tabelas ficam por cima do desenho. Se já houver layouts da planta dessas parcelas, o SIGEF
  pergunta: **atualizar o existente** ou criar um novo. Com várias parcelas fica um layout por parcela; abre-se o
  primeiro e a página Layout avisa quantos foram criados (estão todos na lista). Na página Layout, um layout da planta tem também "Atualizar da
  planta do SIGEF". **Atualizar mantém as edições** (`sigef_planta_layout.py`): o layout guarda em `origem.base` a planta
  como saiu; ao atualizar junta-se em três vias (base, atual, nova) — os blocos movidos ou escalados levam a planta nova
  com o mesmo movimento, os campos mudados à mão (texto, altura, cor, posição…) ficam, o apagado continua apagado e o
  acrescentado no layout fica igual; o resto vem com os dados de agora (códigos, coordenadas, confrontantes). Os layouts
  feitos antes disto não têm base: na primeira atualização, o que difere da planta de agora conta como editado.
  **Escala do desenho da planta** (na página Layout): "Como no SIGEF", "Automática" ou 1:N; refaz a planta nessa escala
  (fica guardada no layout, `origem.escala_pedida`) mantendo as edições — mas as posições à mão dos rótulos do desenho,
  da quadrícula e da escala gráfica não, porque com outra escala já não servem. Ao atualizar, a planta faz-se na folha
  do layout (se a folha foi trocada lá, a base guardada acompanhou a redução).

## A página Gabinete (`topo.html`; antes "Superfície")

**Seis grupos** na barra lateral (`topo_navegacao.js`), cada um com separadores por cima do painel:

| Grupo | Separadores | Ferramentas no mapa |
|---|---|---|
| **Dados** | Pontos · Grupos (só com projeto) | Navegar |
| **Terreno** | Superfícies · Triangulação · Ver (curvas de nível, mostrar) | Triangulação: as de Edição (virar aresta, apagar, remover, forçar, editar ponto) |
| **Referências** | Referências (ortofoto do projeto, imagens, PDF, DXF, satélite, ortofoto da nuvem) | Navegar |
| **Desenho** | CAD · Cotas · Parcelas | CAD: as do CAD · Cotas: as das cotas · Parcelas: ＋ Parcela, da polilinha, desenhar, desmembrar, unir, quadro de áreas |
| **Análise** | Volumes (comparar, volumes, relatório) · Perfis | Perfis: as dos perfis (sem ativar o desenhar) |
| **Obra** | Estradas · Rotundas · Ligações · Drenagem · Ajustes (um tipo de cada vez) | Navegar (a edição da estrada aberta é no mapa) |

- **Ferramentas pelo contexto:** a barra da esquerda mostra o sítio ("Terreno · Triangulação") e só as ferramentas do
  separador; cada grupo de ferramentas lembra a última usada. Nos separadores sem ferramentas fica só Navegar (uma
  ferramenta escondida não fica ativa). **Os atalhos de teclado funcionam em qualquer separador** (V mostra as de Edição).
- **Fita de comandos em cima do desenho** (`topo_fita.js`, por omissão; fase 1 da "barra tipo CAD"): as ferramentas do
  separador ficam numa fita horizontal por cima do mapa, com ícone e nome, arrumadas em secções com nome (CAD:
  Selecionar · Desenhar · Modificar; Cotas: Medir · Cotar; Triangulação; Perfis; Parcelas: Criar · Dividir · Saídas) e, à
  direita, Navegar e **Coluna** (volta à coluna da esquerda, que também passou a ter ícones; "Ferramentas em cima"
  volta à fita; fica guardado neste computador). São os mesmos botões: cliques e atalhos não mudam; a tecla de cada
  ferramenta aparece pequena no canto do botão.
- **Separadores em cima da fita** (`topo_separadores.js`, passo 1 da disposição tipo CAD): Pontos · Terreno · Referências · Desenho ·
  Cotas · Parcelas · Análise · Obra; cada um abre o painel dele no trilho da direita e mostra a sua sub-barra. Pontos
  (Pontos, Grupos; Importar, Digitar, Exportar) e Obra (Estradas, Rotundas, Ligações, Drenagem, Ajustes) ganharam
  sub-barra; Terreno e Análise levam também os painéis (Superfícies, Ver; Volumes, Perfis) e ações (Triangular;
  Polígono, Relatório); Referências tem Ficheiro, Ortofoto e Da nuvem. O separador acompanha o trilho e a linha de comando (L → Desenho, DI → Cotas). Só na
  fita; na coluna fica como antes. O separador **Vista** tem Ver tudo e mostra/esconde a coluna Objetos, o painel da
  direita, a linha de comando e volta à coluna.
- **Coluna Objetos à esquerda** (`topo_objetos.js`, passo 2; Ctrl+Shift+O ou Vista → Objetos recolhe; fica lembrado):
  árvore com Pontos (e grupos), Superfícies, Desenho CAD por camada (com o número de objetos), Parcelas (com a área),
  Cotas, Perfis e Obra (estradas, rotundas, ligações, drenagem, ajustes). O olho mostra/esconde (camadas, parcelas,
  cotas, perfis, objetos da obra, pontos); um clique abre o painel do objeto à direita (as estradas, rotundas e
  ligações abrem no editor; a parcela fica escolhida); duplo clique aproxima o desenho ao objeto. Atualiza-se a cada
  mudança do desenho. Não aparece em ecrãs estreitos.
- **Propriedades e Camadas na coluna da direita** (`topo_propriedades.js`, passo 3): em cima, **Propriedades** do que
  está escolhido — linha/polilinha (camada, vértices, comprimento ou perímetro, área se fechada, cotas, limite da
  superfície; Abrir/Fechar, Inverter, Explodir, Bloco, Apagar; tabela dos vértices com E, N, Z editáveis e ✕ para
  apagar), texto (texto, camada, altura em mm, rotação, alinhar; Apagar), bloco (camada, E/N/Z, rotação, escala;
  Explodir, Apagar), vários objetos (tipos, camada de todos de uma vez, comprimento e área das fechadas; Criar bloco,
  Explodir, Apagar), parcela (nome, área, perímetro, viva/ligada, anotação, cor), cota (valor, texto próprio, cor,
  visível; Aproximar, Apagar; várias de uma vez), ponto do projeto (E, N, Z, descrição e origem editáveis, gravadas
  na base dos pontos; escolhe-se com ◎ na lista ou com Selecionar num sítio sem objetos do CAD, com os pontos à
  vista; Esc larga) e o objeto da obra aberto (estrada, rotunda ou ligação: nome, visível, comprimento, PK inicial,
  PI/PIV; Duplicar, Apagar; o coletor/valeta aberto: nome, visível, cor, caixas, comprimento, inclinações, soleiras,
  entrega e o resumo da verificação; Aproximar, Apagar; o ajuste aberto: onde, ativo, Δz e raio (ponto) ou troço em PK
  e Δz (perfil); Apagar);
  sem nada escolhido, a camada atual e o que há no desenho. Em baixo, **Camadas**: atual, olho, cor, nome (┄
  tracejada, Q quebra) e quantos objetos; "+ Camada" e "Gerir…" vão ao painel do CAD. No meio continua o painel do
  separador. As duas secções recolhem-se (fica lembrado); as mudanças gravam e entram no Ctrl+Z.
- **Painéis arrumados na fita** (passo 4): com os separadores em cima, o trilho de ícones da direita e a sub-barra do
  painel (Pontos/Grupos, Superfícies/Triangulação/Ver...) escondem-se — escolhe-se pelos separadores (Terreno ganhou
  "Edição" para a triangulação). O painel do separador fica entre as Propriedades e as Camadas; Vista → Painel
  recolhe e volta a abrir a coluna. Enquanto as Propriedades estão abertas, o painel do CAD deixa de repetir a linha,
  o texto, o bloco e a seleção múltipla. No modo coluna tudo fica como antes.
- **Barra de cima e espaço do desenho:**
  - à vista Início, Projeto, Visualizador, Gabinete e Layout; as outras páginas no menu **Mais ▾**, com alfinete para as
    fixar (guardado neste computador, `vertice_fixas`); a página aberta aparece sempre;
  - Desfazer, Refazer e Ver tudo na barra de cima (como no SIGEF, Layout e Voos); a linha de comando tem uma linha, com a
    última resposta à direita, e clicar nela abre as 8 últimas; em ecrãs baixos ou estreitos a fita e as colunas encolhem;
  - a instrução da ferramenta aparece só no rodapé (duas linhas pequenas, se não couber); os botões que já estão na fita
    não se repetem no painel (classe `so-coluna`: só no modo coluna); as Camadas abrem sozinhas só no Desenho;
  - **projeto vazio** (`topo_comecar.js`): Importar pontos, Digitar, Importar DXF e Tirar da nuvem no meio do desenho; na
    página Projeto, o botão amarelo é o próximo passo possível;
  - as cores escuras das camadas e etiquetas clareiam só no ecrã (`corClara` no `topo.html`); o DXF não muda;
  - no SIGEF, a barra e a pesquisa ficam por cima do mapa, sem o tapar; o Visualizador abre com o pick desligado.
- **Apagar, escrever e guardar, iguais em todo o programa** (`escolha.js`, `barra.js`):
  - o que se desfaz apaga-se sem perguntar, com um aviso em baixo e o botão **Desfazer** (8 s; sai logo que se faça outra
    coisa): pontos, parcelas, perfis, estradas, rotundas, ligações, drenagem, ajustes e referências do Gabinete; parcelas, notas
    e servidões do SIGEF; pontos, lotes e pilhas do Visualizador. O que não se desfaz (superfícies, ficheiros, projetos, layouts,
    pontos na página do Projeto) pergunta sempre e diz o que se perde;
  - os nomes e valores escrevem-se numa janela do Vértice (Enter aceita, Esc cancela); o ponto novo pede número, descrição e
    cota de uma vez; grupos, origens e eixos escolhem-se numa lista;
  - Redes e Registo têm Desfazer e Refazer na barra de cima (Ctrl+Z e Ctrl+Y); nas Redes a fila é por rede e guarda só o que se
    escreve (congelar e descongelar recomeçam-na); na Trajetória os botões valem para os pontos dela;
  - nos Voos, o Delete apaga o voo escolhido; voos, blocos, pedidos e partes não perguntam (as pastas só mudam ao guardar);
  - a secção tipo e a biblioteca de blocos perguntam antes de fechar com mudanças; apagar um voo da Fotogrametria e unir
    parcelas fazem uma só pergunta, com um botão por ação, e Cancelar não faz nada;
  - Registo sem nuvens e GNSS sem sessões dizem por onde começar; a Fotogrametria abre em Voos;
  - os painéis da estrada, da rotunda e da ligação ficam entre a fita e o fundo e não têm botão Guardar (tudo se guarda sozinho);
  - o estado ("Alterações por guardar", "Guardado às…") vê-se na barra de cima e **Ctrl+S** guarda em todas as páginas que guardam;
  - a primeira superfície de um projeto novo chama-se "Superfície 1"; as que já existem não mudam.
- **Seta (Selecionar), igual em todos os separadores** (`topo_seta.js`; no princípio da fita, com o filtro ao lado):
  - todos os separadores abrem com a seta (o Terreno já não abre em "Virar aresta"); mudar de separador não larga a seleção;
  - **filtro** Tudo / Pontos / Desenho / Cotas: um só, vale em todos os separadores, fica guardado neste computador;
    mudá-lo larga o que deixa de fora; "Pontos" mostra os pontos, se estiverem escondidos;
  - clique escolhe (desenho, depois cota, depois ponto); num sítio vazio, clique-clique = **retângulo**, carregar e
    arrastar = **laço**; para a direita (azul) só o que está inteiro lá dentro, para a esquerda (verde tracejado) também
    o cruzado; Shift junta, **Ctrl tira**; clicar duas vezes no mesmo sítio vazio limpa. O botão do meio e o direito
    movem a vista (Navegar, N, move com o esquerdo);
  - **Delete** apaga o que está escolhido em qualquer separador (com pontos à mistura pergunta uma vez por tudo; em
    Parcelas, sem mais nada escolhido, a parcela; sem nada, diz porquê). Também o comando APAGAR (ERASE);
  - **Esc**, uma coisa de cada vez: larga o que está em curso, volta à seta, limpa a seleção;
  - Propriedades com tipos diferentes escolhidos: quantos de cada, "Só o desenho / as cotas / os pontos", Limpar e Apagar;
  - o Ctrl + clique já não apaga um troço de linha: botão direito sobre ele › **Apagar este troço**.
- **Selecionar pontos por áreas** (`topo_pontos_selecao.js`; separador Pontos → secção Selecionar, ou os botões no
  painel dos Pontos na disposição em coluna):
  - **Polígono:** clicar os vértices, Enter ou duplo clique fecha (Backspace tira o
    último). **Dentro de linhas:** clique numa polilinha fechada do desenho (as áreas de um DXF importado); com
    polilinhas fechadas já selecionadas no Desenho usa-as logo (também o botão **Pontos dentro** nas Propriedades da
    polilinha ou da seleção múltipla);
  - Shift junta, Ctrl tira, sem tecla substitui; só contam os pontos à vista (o filtro dos grupos aplica-se); os
    selecionados ficam com um quadrado azul-claro;
  - nestas ferramentas o botão esquerdo é da seleção; o do meio e o direito movem a vista (como já faziam em todo o lado);
  - **Propriedades** de vários pontos: quantos, cotas mínima e máxima, extensão; Aproximar, **Inverter** (os outros
    pontos à vista), Limpar (Esc) e **Apagar** (ou Delete; pede confirmação). Para ficar só com o que está dentro de uma
    área: selecionar pela área → Inverter → Apagar. Um só ponto selecionado mostra as Propriedades do ponto;
  - **Repor:** logo a seguir a apagar, Ctrl+Z (em qualquer separador; entra no Desfazer da página pela ordem das ações, e Ctrl+Y volta a apagar) ou o botão "Repor N pontos apagados" do painel
    volta a pôr os pontos tal como estavam (`/pontos/repor`; o `/pontos/apagar` devolve agora os registos apagados).
    O `pontos.json` também fica com o `.bak` de sempre;
  - a contagem dos Pontos na coluna Objetos passa a acompanhar as mudanças (importar, apagar).
- **Menu do botão direito no desenho** (`topo_menu.js`; as opções do Desenho em `topo_cad.js`): carregar e largar o botão direito sem mexer o rato abre
  o menu; carregar e arrastar continua a mover a vista. Submenus, setas, Enter e Esc (o Esc só fecha o menu). Mostra o
  que serve à seleção:
  - **pontos selecionados:** Adicionar ao grupo ▸ (e "Novo grupo com a seleção…"), Tirar do grupo ▸, Criar grupo com a
    seleção…, Aproximar, Inverter, Limpar, Apagar…. Como as condições de um grupo têm de se cumprir todas, num grupo
    com outras condições (código, origem, zona…) "Adicionar" põe os números num grupo auxiliar "<nome> · manual"
    incluído nele; num grupo só de números, acrescenta-os lá. "Tirar" tira-os dos números e, se ainda puderem entrar
    por outra via, põe-nos nas exclusões. Os números ficam em intervalos (1000-1500, 1502…);
  - **polilinhas fechadas selecionadas no Desenho:** Pontos dentro ▸ (Selecionar / Juntar à seleção), **Apagar os pontos
    fora…** e Apagar os pontos dentro… (só os pontos à vista; pedem confirmação e o Repor/Ctrl+Z volta a pô-los);
  - **objetos do Desenho selecionados** (o clique direito num objeto, sem nada escolhido, escolhe-o): Mudar de camada ▸,
    Mover e Copiar (um objeto), Rodar, Escala, Espelhar, Paralela (uma linha), Explodir, Criar bloco…, Inverter o
    sentido, Fechar/Abrir, Limite da superfície, Selecionar semelhantes ▸ (da camada, os mesmos blocos, as fechadas da
    camada), Isolar/Esconder a camada, Mostrar todas as camadas; numa polilinha fechada **Criar parcela** e **Cota de
    área**, numa aberta **Perfil por esta linha** (abre o formulário do perfil com os vértices), nas fechadas **Enviar
    para o SIGEF**; Apagar;
  - **a meio de um comando** (só estas): na polilinha Terminar, Fechar, Desfazer o último vértice, Arcos/Retas, Cancelar;
    nos outros comandos Cancelar e Terminar o comando (no Rodar, também rodar o ângulo do painel);
  - **clique sem nada selecionado:** Repetir <último comando> (ou Terminar o comando, com um comando ativo), Desfazer,
    Refazer, Ver tudo, Selecionar tudo ▸ (pontos à vista, objetos da camada atual, todos os objetos à vista), Copiar as
    coordenadas daqui (E, N e o Z da superfície, separados por tabulação) e **Ponto novo aqui…** (número e descrição,
    com o próximo número livre; o Z vem da superfície ou pede-se);
  - outros módulos acrescentam opções com `MENU_CONTEXTO.registar(fn, { ordem, exclusivo, vazio })`.
- Os grupos com muitos números (listas de milhares de pontos) avaliam-se depressa: o `grupos.py` funde os intervalos e
  procura-os por bisseção (o resultado é o mesmo).
- **Linha de comando por baixo do desenho** (`topo_comandos.js`, fase 2; esconde-se com o botão "Comando" da fita):
  - **comandos escritos**, em português ou à AutoCAD/ZWCAD: L/PL polilinha, REC, C círculo, H hatch, B bloco, DT texto,
    O offset, TR trim, EX extend, F fillet, J juntar, M mover, CO copiar, RO rodar, MI espelhar, SC escala, BR quebrar,
    DI medir, DLI cota, AA área, DAN ângulo, RUMO, ID coordenadas, PA parcela, P navegar, Z ver tudo, U desfazer, `?` lista;
    abrem o separador certo e ativam a ferramenta (o mesmo botão da fita);
  - **pontos escritos** (CAD e Cotas), em vez de clicar: `E,N` ou `E,N,Z` (coordenadas reais), `@dE,dN` (relativas ao
    último ponto), `@dist<azimute` (graus a partir do Norte, no sentido dos ponteiros) e só a distância (na direção do
    cursor). Valem como um clique com snap nesse ponto (o `topo_cad.js` aceita-o em `pontoNoCursor`, por `CAD.comPonto`);
  - **opções do comando em curso** ao lado do pedido, como nos CAD modernos: `Polilinha: [Arcos · Fechar · Desfazer]`
    (depois do 1.º vértice; também C e U), Offset `[Distância <…>]`, Fillet `[Raio <…>]`, Rodar `[Ângulo <…>]`, Escala
    `[Fator <…>]`, Espelhar `[Apagar original <Não>]`. Clica-se na opção ou escreve-se a letra destacada (ou o nome) +
    Enter; as opções vêm antes dos outros comandos (a desenhar, "F" é Fechar e não Fillet). As de valor perguntam-no na
    linha com o atual entre `< >` (Enter vazio mantém, Esc desiste sem largar o comando) e mudam também o painel
    (`CAD.opcaoComando` / `definirOpcaoComando`). A rodar, com o ponto base dado, um número escrito é o ângulo. Para
    juntar opções a outro comando: uma entrada em `OPCOES` do `topo_comandos.js`;
  - Enter vazio termina; sem nada em curso, Enter (ou espaço) vazio repete o último comando; Esc cancela;
  - mostra a ferramenta ativa e a instrução dela, e as duas últimas linhas;
  - **só arranca com Enter ou espaço** (desde 2026-12): com a linha à vista, tudo o que se escreve com o rato no desenho
    (letras, números, @, ?) vai para ela, como no AutoCAD/ZWCAD; "pl" já não abre o Perfil e a Polilinha pelo caminho.
    Depois de executar, a linha larga o teclado (Delete, Esc e espaço voltam ao desenho); com ela vazia, o Backspace
    desfaz o último vértice. **Com a linha escondida, ficam os atalhos de uma tecla de sempre** (L, O, T, M, V, A…).
  - **sugestões enquanto se escreve** (fase 4): a lista por cima da linha mostra os comandos que começam pelo que se
    escreveu (o exato primeiro; com 2 letras ou mais também pelo nome da ferramenta, ex.: "esp" → Espelhar); ↑↓ escolhem,
    Tab completa, Enter ou espaço executam (se o que se escreveu não for um comando, vai o sugerido); `?` mostra a lista toda;
  - **atalhos próprios** (`ATALHOS`, como o acad.pgp): um por linha, `ATALHO COMANDO` (ex.: `PP PL`, `QQ ZJ`); ficam neste
    computador (`vertice:atalhos`), valem em todos os projetos e aparecem primeiro nas sugestões ("seu").
- **Vista** (`topo_vista.js`, fase 4; botão **Zoom** na secção Vista da fita e linha de comando):
  - **Zoom janela** (ZJ, ZW): dois cliques ou carregar e arrastar; não muda a ferramenta nem a seleção;
  - **Zoom anterior** (ZA, ZP): as vistas por onde se passou (as que ficaram paradas meio segundo), até 50;
  - **Vistas guardadas** (VISTA): nome, centro e escala, no projeto (`desenho.vistas`); no menu do Zoom, ir para uma
    ou apagá-la.
- **Referências** (`topo_referencias.js` + `referencias.py`, fase 4; separador **Referências**), como as
  XREF e as imagens raster do ZWCAD, **ligadas ao ficheiro original** (o projeto guarda o caminho, `desenho.referencias`):
  - **uma só lista, "No desenho"**, pela ordem do desenho (o de cima tapa o de baixo): DXF, a ortofoto do projeto, as imagens e os
    PDF (**▲ ▼** trocam a ordem) e o satélite. Em cada uma: mostrar, opacidade, enquadrar e Remover (o ficheiro fica). O mostrar e
    a opacidade da ortofoto do projeto ficam lembrados neste computador, por projeto. Estão também na coluna Objetos. Antes, a
    ortofoto e o satélite estavam em Terreno → Ver, e as referências numa janela solta;
  - **Feitas da nuvem**: as ortofotos e as plantas geradas no projeto (lidas ao abrir o separador), com o tamanho em disco, para juntar ou importar.
    **Apagar…** (com confirmação) manda para a Reciclagem do Windows só o que o Vértice gravou nessa pasta (imagens, `.tfw`, `.ovr`, `.vrt`,
    DXF e ficha) e tira a imagem do desenho; se a pasta tiver outros ficheiros, fica. Se algum estiver aberto noutro programa, avisa e
    continua na lista (`planta_nuvem.apagar`);
  - **imagens** (GeoTIFF, JPG/PNG/TIF com .jgw/.pgw/.tfw, JP2…): com georreferência ficam no sítio (noutro sistema são
    reprojetadas para o EPSG do projeto); sem ela aparecem à vista (80 % da largura) e colocam-se **por 2 pontos**
    (origem na imagem → destino com o snap do CAD, duas vezes: move, roda e põe à escala; Enter depois do 1.º par só
    move). Ao longe mostra-se uma versão reduzida (4096 px de lado); **de perto lê-se do ficheiro só o bocado à vista, com a
    resolução original** (imagens de 8 bits que não precisem de reprojeção). Uma imagem em blocos (`.vrt`) é uma só referência;
  - **PDF**: a página escolhida, à escala do papel (1:escala da Biblioteca) e depois colocada por 2 pontos. **Usa o módulo
    `pypdfium2`** (o GDAL do `nuvem` não lê PDF), instalado no `nuvem` e levado pelo `montar_portatil.bat`; numa
    instalação sem ele, avisa;
  - **DXF**: linhas e textos (lidos com o `dxf_importar.py`), num tom só ou com as cores das camadas, esbatidos e por
    baixo de tudo; **snap** nas linhas (opcional, só as perto do cursor); não se editam nem saem no DXF do projeto;
  - opacidade, mostrar, enquadrar (◎), **⟳ recarregar** (e ao abrir o projeto, se o ficheiro mudou), tirar (o ficheiro
    fica); desfazer incluído. As pré-visualizações e as leituras ficam em `projetos/<id>/referencias/`.
- **Menu rápido junto ao cursor** (`topo_quad.js`, fase 4, como o "Quad" do BricsCAD): no Selecionar do Desenho, parar
  o cursor meio segundo sobre um objeto selecionado mostra ao lado as ações mais usadas (mover, copiar, rodar, escala,
  espelhar, offset, matriz, alinhar, copiar propriedades, apagar). Some ao afastar o cursor, com Esc ou ao clicar
  noutro sítio. **Novo e ligado por omissão**; desliga-se no botão **QUAD** da barra de estado.
- Carregar no grupo aberto recolhe / abre o painel (como antes). O grupo e o separador de cada grupo lembram-se na sessão.
- **Camada por cima do que existia:** os painéis de sempre (e os seus botões, escondidos) continuam com os mesmos
  `data-aba`; abrir um painel por código (CAD, Cotas, menu Saídas, `Subabas.mostrar`) faz o grupo e o separador
  acompanharem (evento `subaba`). A Obra filtra com `OBRA.filtrar(tipo)` (`topo_obra.js`) e mostra/esconde as
  secções de drenagem e ajustes.
- **Mudança de comportamento:** ao abrir uma superfície numa sessão nova, fica-se em Terreno · Superfícies com
  Navegar (antes ficava logo "Virar aresta"); para editar a triangulação, Terreno → Triangulação.

- **Desfazer/refazer em tudo** (`topo_historico.js`): Ctrl+Z, e Ctrl+Y ou Ctrl+Shift+Z, pela ordem real das ações. Cobre superfície, pontos do projeto apagados (no mapa ou na lista), CAD, parcelas, cotas, perfis, estradas, rotundas e ligações. A superfície também se refaz (guarda-se o estado antes de desfazer; Triangular de novo limpa-lhe o histórico). Fora daqui: importar, digitar e editar pontos do projeto, e os grupos. Alterações da mesma parte em menos de 1 s contam como uma.
- **Perguntas com botões** (`escolha.js`, `ESCOLHA(texto, botoes)`): apagar triângulos por polilinha (dentro / fora) e eixo de estrada por DXF (estrada nova / substituir); Cancelar e Esc nunca executam nada. **Triangular** sem superfície propõe criá-la com os pontos do projeto; **Nova superfície** já traz um nome livre.
- **Teclas:** dentro de caixas de texto (incluindo as de várias linhas), as teclas são do texto. A **barra de espaço** termina o comando, repete o último e confirma (como no AutoCAD).
- A barra de mensagens fica sempre numa linha (o mapa não "salta").

### Superfícies, Pontos e Grupos
- **Apagar triângulos** também por polígono desenhado e por polilinha fechada do CAD (dentro ou fora) (`topo_selecao.js`).
- **Superfícies:** várias por projeto, com estilos, "nos perfis", terreno das estradas, LandXML de ida e volta.
  A "em edição" do painel é a do endereço (`sup=`); antes, uma superfície acabada de criar aparecia vazia e a
  anterior "em edição" até se recarregar a página.
- **Superfície de uma zona da nuvem…** (botão nas Superfícies): ver "Keypoints de uma zona".
- **Transladar…** (botão no painel dos Pontos; também no SIGEF, ao lado de "Importar sigmas"; `transladar.js` +
  `transladar.py`): desloca em ΔE/ΔX, ΔN/ΔY, ΔH/ΔZ, escritos ou **pela base** (o número de um ponto e as coordenadas
  corrigidas dele; mostra as atuais; H vazio = não muda). Move os pontos (todos, só os de um grupo, ou nenhum), o
  desenho CAD (linhas, textos, blocos, cotas, parcelas; o Z só onde já há cota) e o SIGEF (vértices e servidões; com um
  grupo, só os vértices ligados a esses pontos). Grava antes o que houver por gravar, faz uma cópia de segurança do
  projeto e recarrega a página; o aviso do que se fez tem **Desfazer** (o deslocamento contrário). Não mexe nas parcelas
  certificadas do INCRA, nas superfícies, nas nuvens nem nas estradas/rotundas/ligações/drenagem/ajustes (avisa).
- **Pontos:** os pontos do projeto no desenho (como na planta, com estilos); a lista, importar CSV com pré-visualização,
  digitar, editar, apagar e exportar CSV são o **gestor comum de pontos** (`pontos_gestor.js`), o mesmo da página do Projeto.
  No modo **Simples**, etiquetas à escolha: número, cota e descrição; a opção "Etiquetas dos pontos" (Terreno → Ver)
  mostra as três em qualquer modo, também sem superfície.
- **Ortofoto para o CAD** (`topo_orto_cad.js`, `orto_cad.py`; Referências → a ortofoto do projeto → **Para o CAD…**): o Civil 3D e o
  ZWCAD não abrem BigTIFF, e gravar ECW exige licença. Sai para `<saídas>/ortofotos_cad/<nome>/` (nunca por cima):
  **blocos JPEG** de 8000 px com `.jgw` e um DXF que os monta (camada ORTOFOTO, por omissão), ou **um só GeoTIFF** com
  compressão JPEG e `.tfw`, sempre TIFF clássico (se passar dos 4 GB pára e propõe os blocos). Resolução original ou
  mais leve; a ortofoto toda ou só a zona à vista. Fora da zona voada (alfa, máscara ou sem dados) fica branco, e os
  blocos vazios não se gravam. Aceita RGB, cinzento, paleta e imagens rodadas (endireita-as); 16 bits recusa. As
  coordenadas são as da ortofoto: não reprojeta. O original só se lê; se estiver só na nuvem (Synology, OneDrive…),
  avisa e pergunta antes de a descarregar. Corre em segundo plano, com percentagem e Cancelar. Medido: 15 487 × 14 792 px
  (650 MB) → 52 MB em 8 s. Por confirmar no Civil 3D/ZWCAD.
- **Ortofoto da nuvem, com as linhas a sobressair** (`topo_orto_nuvem.js`, `orto_nuvem.py`, `linhas_terreno.py`; Referências
  → **Da nuvem…**; 4.ª etapa das ortofotos vetorizadas). Escolhem-se as nuvens e a zona (à vista, retângulo ou
  polilinha fechada do CAD); sai para `<saídas>/plantas/<nome>/` em segundo plano, com percentagem e Cancelar:
  - **Imagem** vista de cima em cor real, cinzento ou relevo sombreado: GeoTIFF + `.tfw` em blocos de 8000 px e um DXF que os
    monta. Píxel automático (pela densidade) ou de 1 a 20 cm. **Só o chão** tira árvores, cabos, viaturas e edifícios.
  - **Píxel** de 2 mm a 50 cm; com ele escolhido, a janela diz logo quantos píxeis e blocos saem. Se for mais fino do que 0,6 × a
    distância média entre pontos, avisa que não traz mais detalhe. O automático continua a escolher de 2 cm para cima;
  - **Densidade vertical** (outra opção de imagem, como no PointCab): em cada píxel conta quantas fatias de 10 cm de altura têm
    pontos, e quanto mais, mais escuro (3 m ou mais dá preto). Mostra o que está por baixo dos telhados: paredes, pilares e
    postes saem escuros, chão e lajes claros. Contam-se fatias, e não pontos, para uma parede não escurecer só por estar mais
    perto do scanner. O tom diz a altura com pontos, não a cota. Sem realce nem "só o chão", que são do que se vê de cima. As
    paredes que se veem aqui podem sair em linhas (ver "Desenhar as paredes").
  - **Desenhar as paredes** (opcional, com qualquer imagem): linhas na camada `NUVEM_PAREDES` do que sobe a pique (1,5 m ou mais, ou
    a altura que se der), mesmo debaixo dos telhados: paredes, muros altos e pilares (tubos e pilares redondos em arcos e
    círculos), com a cota do chão ao pé. Usa o detetor das plantas de edifícios no eixo mais denso de cada parede. Nada distingue
    uma parede de um contentor, um camião, uma pilha ou um passadiço: são para rever. Numa nuvem de drone só saem
    as fachadas que ele apanhou. Para uma planta a uma altura certa, o corte horizontal continua a ser o melhor.
  - **Realce** (opcional: sem, suave, forte): sombreado de várias direções e traço escuro onde o declive muda (lancis, muros,
    degraus, taludes, beirados e cumeeiras). Está na própria imagem: não há nada para limpar. Cada aresta é um
    traço contínuo de uns 6 cm (nunca menos de 1,6 píxeis), só com 1 m ou mais.
  - **Linhas** (opcional, desligadas por omissão), no mesmo DXF, em 3D: `NUVEM_ARESTA_CIMA`, `NUVEM_ARESTA_BAIXO` e
    `NUVEM_EDIFICIOS` (contorno dos telhados, com a cota do chão). Sensibilidade e comprimento mínimo à escolha. Entram no
    Gabinete pela importação de DXF; as arestas podem servir de linhas de quebra, mas nada é aplicado sozinho.
  - Como se acham: grelha do chão (classe 2) com a célula pela densidade (5 a 25 cm), cristas da mudança de declive seguidas em
    linhas e afinadas no perfil através da aresta. Os troços direitos com 1,5 m ou mais passam a retas ajustadas (mexem no
    máximo uns 15 cm, ou uma célula); as curvas ficam como estão. Numa face vertical, a de cima e a de baixo ficam quase juntas, ao meio da
    face. Num terreno de ensaio com 400 pontos/m²: lancil de 12 cm a cerca de 2 cm em planta e menos de 1 cm em cota; cantos
    do telhado a 5 cm. O contorno encosta-se à beira do telhado: onde a altura cai a metade.
  - **Limites:** é para rever: vegetação, entulho, viaturas e pilhas de madeira também dão linhas, e uma copa lisa pode passar
    por edifício. Com drone, os lancis baixos podem escapar (com 60 pontos/m² o lancil de ensaio não saiu). Mudanças só de cor
    (pintura, asfalto/relva ao mesmo nível) não se detetam. Sem chão classificado, as linhas saem pior e os edifícios podem
    não sair. Os contornos dos edifícios
    numa zona por ladrilhos saem de uma grelha mais grossa, por isso com um pouco menos de precisão.
  - **Zonas grandes:** o realce, as arestas e as paredes fazem-se por ladrilhos com folga, e as linhas cortadas cosem-se nas juntas:
    a zona sai inteira, sem emendas. O máximo passa a 600 milhões de células (cerca de 1,2 km de lado numa nuvem densa) e 400
    blocos de imagem; antes de gravar vê se há espaço no disco. As imagens grandes levam versões reduzidas ao lado (`.ovr`),
    que servem ao Gabinete; o CAD não precisa delas.
- **Satélite** (`topo_satelite.js`, Referências → Satélite): imagens da Esri por baixo do desenho e da ortofoto,
  postas no sistema do projeto com os polinómios de `/api/plano/geo`; ligar e opacidade (guardados neste computador).
  Precisa de internet; serve para conferir, não para medir.
- **Gestores comuns:** `pontos_gestor.js` (Projeto e Gabinete) e `grupos_gestor.js` (Projeto, Gabinete e Visualizador):
  a mesma lista, procura, importação e editor de grupos em todo o lado. No Visualizador (e no Registo) a caixa de cada grupo quer dizer
  "à vista": desmarcar esconde os pontos dele na nuvem, no perfil e no corte horizontal, e ◉ mostra só esse grupo. Na planta do
  Gabinete é igual (a escolha é guardada à parte da do Visualizador). No Projeto, os grupos não têm a caixa "mostrar"
  (não há mapa: `ativos()` é opcional no gestor). A verificação dos pontos cria grupos e o gestor recarrega. O
  Visualizador mantém a sua lista de pontos (`picker.js`), porque é a do picar em 3D (seleção, lotes, renumerar).
- **Grupos:** estilos de ponto e de etiqueta e camada por grupo, comparação de pontos com uma superfície (relatório HTML, CSV com `;` e ponto decimal, e DXF).

### CAD (`topo_cad.js` + `cad_geo.js`)
- **Ferramentas:**
  - **Selecionar** (padrão);
  - **Polilinha L** (snap à própria linha; clicar no 1.º vértice fecha);
  - **Offset O**, **Trim T**, **Fillet F** (R = 0 faz o canto), **Juntar J**;
  - **Mover M**, **Copiar K**, **Rodar R** (ângulo pelo rato ou escrito);
  - **Hatch H**, **Bloco B**, **Texto E** (MTEXT, várias linhas, altura em mm de papel).
  - **Extend X** (até à primeira linha à frente), **Círculo** (CIRCLE verdadeiro no DXF), **Retângulo**, **Espelhar** (com ou sem o original), **Escala** (fator), **Quebrar** (tira um troço; o mesmo ponto parte a linha);
  - na Polilinha: **arcos por 3 pontos (A)**, **Ortho (F8)** e **próximo vértice por distância e azimute** (a partir do Norte).
- **Precisão ao desenhar (como nos CAD modernos):**
  - **barra de estado** no rodapé: **SNAP (F3)** suspende/volta a ligar os snaps sem perder os escolhidos; **ORTO (F8)**;
    **POLAR (F10)** com o incremento (5°–90°, 15° por defeito); **RASTREIO (F11)**; **DIN (F12)**. Ortho e polar
    excluem-se. Valem em todas as ferramentas que pedem pontos (polilinha, mover, copiar, rodar, retângulo, círculo,
    espelhar...), medidos a partir do **ponto de referência** (último vértice, ponto base, 1.º canto, centro...);
  - **snaps novos**: **centro** (também com o cursor na volta do círculo), **quadrante**, **tangente** (a partir do
    ponto de referência), **prolongamento** (da ponta de uma linha, depois de a adquirir) e **paralelo** (a um troço
    adquirido). Os círculos já não dão snap aos seus 72 vértices nem aos meios;
  - **adquirir**: parar o cursor meio segundo num snap guarda o ponto (cruz verde) para o rastreio e o prolongamento;
    parar num troço (com o snap paralelo e um ponto de referência) guarda-o; outra vez no mesmo, larga-o. Largam-se
    sozinhos depois de cada ponto dado;
  - **rastreio polar e a partir dos snaps**: sem snap, o cursor agarra-se (a 10 px) às direções polares a partir do
    ponto de referência e às horizontais/verticais (ou polares) dos pontos adquiridos; onde duas guias se cruzam,
    ao cruzamento. Guias verdes tracejadas, com a distância e o azimute;
  - **entrada dinâmica** junto ao cursor: distância e azimute (do Norte, horário) ao ponto de referência; os números
    escritos vão para lá (distância, Tab, azimute, Enter ou espaço); sem azimute segue a direção do cursor (já com o
    polar/ortho). Sem ponto de referência, os números vão para a linha de comando, como antes;
  - **DE** ("a partir de": ponto base e depois @deslocamento) e **M2P** (meio entre 2 pontos), escritos na linha de
    comando a meio de um comando. As relativas (@) passam a contar a partir do ponto de referência do comando em
    curso (antes, fora da polilinha, contavam do último ponto escrito);
  - **pré-seleção**: o objeto que o próximo clique escolhe fica realçado (Selecionar e as ferramentas que pedem um
    objeto); com vários sobrepostos, **Tab** alterna entre eles (Selecionar) e o clique escolhe o realçado.
- **Ferramentas de edição** (`topo_cad_edicao.js`; fita do Desenho, secção Editar, e linha de comando):
  - **Esticar (S):** janela de cruzamento; os vértices lá dentro andam do ponto base ao destino, os objetos inteiros
    lá dentro (e os círculos com o centro lá dentro) mudam-se;
  - **Matriz (AR):** em grelha (linhas × colunas e espaçamentos), polar (itens, ângulo total, rodar ou não; clique no
    centro) ou ao longo de uma linha (n itens ou a cada x m, alinhados ou não); pré-visualização antes de aplicar;
  - **Chanfro (CHA):** duas distâncias, entre dois troços seguidos da mesma linha ou nas pontas de duas linhas (põe o
    troço do chanfro);
  - **Alongar (LEN):** mais/menos x m, comprimento total ou percentagem, na ponta mais perto do clique (encurtar pode
    comer troços inteiros);
  - **Alinhar (AL):** dois pares origem → destino (Enter depois do 1.º par só move); roda e, se quiser, põe à escala;
  - **Dividir (DIV, ME):** em n partes iguais ou a cada x m — vértices novos na linha (com a cota interpolada), blocos
    (alinhados com a linha ou não) ou partir a linha;
  - **Copiar propriedades (MA):** camada; nos textos a altura e o alinhamento; nas fechadas o preenchimento;
  - **Duplicados (OVERKILL):** linhas (iguais nos dois sentidos, fechadas a começar em qualquer vértice, na mesma
    camada), textos e blocos repetidos e vértices seguidos repetidos — na seleção ou em tudo o que está à vista;
  - **Seleção rápida (QS):** por tipo, camada, comprimento, área, cota Z média, texto ou bloco; pode juntar à seleção;
  - **Ctrl+C / Ctrl+V:** o ponto base é o canto de baixo à esquerda (Ctrl+Shift+C escolhe-o); Ctrl+V cola com o ponto
    base no clique, Ctrl+Shift+V nas coordenadas originais. Fica neste computador, por isso também passa de um
    projeto para outro (com as camadas e os blocos que faltarem);
  - **grips:** o ponto de inserção de um texto ou bloco selecionado (quadrado azul) arrasta-se com snap; **Troço em
    arco** no botão direito de uma linha selecionada (clique num ponto por onde o arco passa).
- **Edição:** arrastar vértices e os "+" (acrescentar vértice), Delete num vértice, botão direito num troço › **Apagar este troço**, tabela de vértices (E, N, Z), inverter, explodir, Shift + clique para seleção múltipla.
- **Retângulo e laço**: os da seta comum (ver "Seta (Selecionar), igual em todos os separadores"). Contam as linhas, os
  blocos (as linhas deles) e os textos (a caixa), só das camadas visíveis.
- **Snaps:** ponto, extremidade/vértice, meio, interseção, perpendicular, mais próximo. A cota vem do ponto ou é interpolada.
- **Camadas** com cor, tipo de linha, **espessura** (0,09 a 2 mm; sai no DXF como *lineweight* da camada) e **Q** (linha de quebra).
  **ESP** na barra de estado mostra as espessuras no ecrã (as camadas sem espessura mostram 0,25 mm); sem ESP, as
  linhas ficam como sempre. **Escala do tipo de linha** (por cima das camadas; 1 por omissão) estica ou encolhe os
  tracejados no ecrã e no DXF (`ltscale` do `desenho`; no DXF, ltscale = escala × escala do desenho / 1000).
- **Linhas de quebra e limite**: aplicam-se à superfície em edição.
- **Blocos:** criar (nome e ponto base), inserir (rotação e escala), **📚 guardar na biblioteca**, inserir blocos da biblioteca.
- **DXF:** polilinhas 3D, HATCH, blocos verdadeiros (definição + INSERT), MTEXT.
- **Importar DXF** (`dxf_importar.py`):
  - linhas, polilinhas 2D/3D (com arcos), arcos, círculos, elipses, splines, textos; blocos explodidos (opcional);
  - escolha das camadas, cotas Z (DXF, superfície ou zero), cores das camadas do DXF;
  - aviso se o desenho estiver a mais de 5 km do projeto.
- **Camadas da Biblioteca:** "+ Camada" propõe as da Biblioteca (marcadas 📚); "Estilos da Biblioteca" volta a aplicar as cores e os tipos de linha de lá.

### Cotas (`topo_cotas.js`)
- **Selecionar** (padrão; arrastar ajusta o afastamento, a etiqueta ou a cota), **Medir** (2D, 3D, desnível, inclinação, azimute, perímetro, área; pode guardar como cota).
- **Tipos:** distância, área (clique dentro de uma área fechada: **viva**, com a opção de descontar as áreas fechadas lá dentro; ou polígono, fixa), ângulo, **inclinação** (2 pontos ou cada troço de uma linha 3D, com seta a descer), rumo/azimute, coordenadas.
- **Em série:** **Contínua** (DCO) continua a última cota de distância (ou a selecionada; um clique numa cota escolhe-a)
  com o mesmo afastamento; **De base** (DBA) mede todas a partir do 1.º ponto da cota de referência, cada uma 2,2 × a
  altura do texto mais afastada. Ponto a ponto, até Esc.
- **Raio (DRA) e Diâmetro (DDI)** de um círculo do CAD ou de um troço em arco de uma polilinha (círculo pelos 3 vértices
  à volta do clique): seta na circunferência, cruz no centro (raio), patamar horizontal e "R x" / "Ø x"; arrastar move
  o texto.
- **Chamada com seta** (LE, MLEADER): ponta da seta, cotovelo, texto (várias linhas: ✎ na lista); patamar horizontal
  para o lado do cotovelo, texto alinhado à esquerda ou à direita.
- **Estilos de cota** (painel das Cotas): "Padrão" são as opções gerais; "Novo estilo" copia os valores atuais
  (casas decimais, altura do texto, pontas — traço oblíquo, seta ou ponto — e cor). As cotas novas usam o estilo
  escolhido; "Aplicar às selecionadas" muda o das selecionadas; apagar um estilo passa as cotas dele ao Padrão. Cada
  texto leva a altura do seu estilo (no ecrã e no DXF).
- **Cotas associativas:** os pontos apanhados com snap num vértice de uma linha do CAD ficam presos a ele (marcadas
  "associativa" na lista): quando a linha muda (mover, esticar, arrastar o vértice…), a cota acompanha e o afastamento
  mantém-se; raio e diâmetro acompanham o círculo/arco. Se a linha deixar de ter esse vértice (apagada, ou com
  vértices a mais ou a menos), a cota fica onde está e deixa de ser associativa.
- Ângulos em GMS, graus decimais ou grados. Texto próprio. DXF na camada COTAS (setas e pontos cheios como HATCH;
  MTEXT com a altura de cada estilo).

### Parcelas (`topo_parcelas.js`)
- Clique dentro de uma área fechada pelas linhas do CAD; as parcelas são **vivas** (acompanham as linhas).
- **Por polilinha:** "Escolher polilinha" (clicar numa polilinha fechada do CAD) ou "Desenhar" (cria a polilinha na camada PARCELAS); a parcela fica ligada à linha (`linha`) e acompanha-a.
- **Áreas a descontar (escolhidas):** no editor da parcela (✎), a lista das linhas fechadas lá dentro (edifícios, tanques…); só se descontam as que se marcam (por defeito, nenhuma). Passar o rato realça-a no desenho; mostra área bruta, descontado e área.
- Etiqueta (nome, área m²/ha, perímetro, anotação) que **se arrasta** (ferramenta Parcela; "Repor posição" no editor); preenchimento com as ilhas vazias; quadro de áreas em CSV; DXF (camadas `PARCELAS` e `PARCELAS_ETIQUETAS`, ilhas e hatch com furos).
- **Desmembrar e Unir** (botões no painel das Parcelas e secção "Dividir" da fita; comandos `DES` e `UNI`;
  `topo_divisao.js` + `parcela_divisao_geo.js`, a mesma geometria do SIGEF): **Desmembrar** a parcela escolhida "pela
  linha" (1.º ponto no contorno, pontos do meio com o snap do CAD, último no contorno; também por pontos escritos na
  linha de comando) ou "pela área" (m² ou ha; divisória paralela a um lado ou a partir de um vértice). A caixa mostra
  as duas áreas antes de confirmar (Enter). Numa parcela **viva**, a divisória fica no CAD (polilinha na camada
  PARCELAS, com as cotas interpoladas) e as duas partes são parcelas vivas; numa parcela **ligada a uma polilinha**, a
  polilinha passa a ser a parte que fica e a parte nova é outra polilinha na mesma camada. Se as linhas do CAD
  partirem a parcela de outra maneira, não muda nada e avisa. **Unir**: a primeira parcela e depois a vizinha; fica a
  primeira (nome, cor). Vivas: a parcela fica com as "sementes" das duas (`sementes` no `obra.json`; o contorno é a
  junção das regiões) e pergunta se apaga as linhas do CAD que só faziam a divisória. Ligadas: a polilinha passa a
  ser o contorno das duas (sem os vértices alinhados da divisória) e a polilinha da segunda sai. Tudo com Ctrl+Z.
  **Em várias parcelas (loteamento)**: o mesmo modo do SIGEF (frente, cortes iguais ou por lista, perpendiculares ou
  paralelos a um lado, ou a partir de um ponto de trás, com testada e nomes em sequência); cada corte é um
  desmembramento como os outros (vivas: divisórias no CAD; ligadas: uma polilinha por parcela), tudo num só Ctrl+Z.

### Análise, Perfis e Obra
- **Análise:** volumes pela malha, "inverter o sentido", relatório HTML/PDF com os perfis e as transversais.
  - "Inverter o sentido" só vale entre superfícies. Contra um projeto (estrada, rotunda, obra), corte é sempre onde o
    terreno está acima do projeto, no painel, na mensagem, nas cores do mapa e nas transversais.
  - As células da malha ajustam-se à área comum (ou ao retângulo do polígono): num sólido simples o volume é exato com qualquer malha.
  - As áreas das transversais são exatas (troço a troço, não por amostras) e as do DXF são as do ecrã e do relatório.
    Conferidas com um relatório de volumes do Civil 3D de uma obra real: diferenças típicas abaixo de 0,1 %.
  - Volumes pelas transversais: onde uma superfície acaba (ou tem uma falha) entre duas transversais, entra mais uma
    secção nesse sítio e o volume fecha aí, em vez de somar meio intervalo para lá. A opção **Fechar as pontas como o
    Civil 3D** (Análise › Perfis, desligada por omissão, guardada por projeto neste computador) soma esse meio intervalo,
    para comparar com relatórios do Civil 3D; o perfil e o relatório indicam quando está ligada.
  - O quadro de volumes de uma estrada não soma o troço interrompido por uma rotunda ou ligação; entram as secções das
    duas bocas. Conferido com sólidos de volume conhecido (`geo.test.js`, `VolumesExatos` e, entre
    duas superfícies, `VolumesDuasSuperficies` em `test_interface.py`).
- **Perfis vivos:** desenhados, por coordenadas ou por alinhamento; PK, pontos, mover pontos; zoom no gráfico; criar estrada a partir de um perfil.
- **Obra:** estradas (diretriz, rasante, secção tipo, pavimento, sobreelevação), rotundas, ligações e implantação.
  - **Clotoides assimétricas:** cada PI tem A de entrada e A de saída (vazio = igual, simétrica); T1 ≠ T2 calculados de forma exata.
  - **Linhas da secção tipo no mapa** (bordos, valetas, cristas a laranja, pés de talude a verde), para todas as estradas visíveis, com cache.
  - **Taludes das rotundas:** do bordo exterior, perpendiculares, contornando as esquinas (concordâncias) e parando nas bocas dos ramos; aterro e escavação (H:1) editáveis no painel; entram na superfície da obra e no DXF.
  - **Ilhéus das rotundas:** arredondados ou **triangulares** (base junto ao anel, ponta no fim do ramo), por ramo.
  - **Taludes das ligações:** à volta de cada concordância, para fora da esquina, até ao terreno; aterro e escavação editáveis; na superfície da obra e no DXF (`LIGACAO_TALUDE_*`).
  - **Secção do bordo** nas ligações e rotundas (`SECCAO.varrerBordo`): a parte da secção da estrada para fora do bordo pavimentado (lancil, passeio, valeta…) e o talude são varridos ao longo das concordâncias e do bordo da rotunda; linhas com os códigos da estrada (encaixam a 1 cm), superfície fechada, DXF nas camadas dos códigos.
  - **Concordâncias das ligações** encostadas aos bordos reais das estradas (também em curva); boca dos braços direita; ramos das rotundas a chegar à cota da estrada na boca (com o abaulamento).
  - **Taludes com concordância:** parâmetro "arredondamento" no bloco talude (1 m por defeito; 0 desliga), parábola entre o troço anterior e o talude.
  - **Obra nos perfis:** no gestor de superfícies, "Obra (automática)" → "Nos perfis" (longitudinal e transversais).
  - **Verificação da norma de traçado** (`topo_norma.js`, no painel da estrada): velocidade base; planta (raio mínimo absoluto e normal, A mínimo do Quadro VIII da JAE P3/94, R/3 ≤ A ≤ R, perceção ≥ 2 s); perfil (inclinação máxima e mínima, raios verticais). Limites editáveis por estrada; os raios mínimos e a inclinação máxima são valores de referência a confirmar.

### Ajustes (Obra → Ajustes: `topo_ajustes.js`)
- **Camada de ajustes** por cima da obra paramétrica, guardada em `obra.json` (`ajustes`), ligada a referências da obra (estrada, código da linha, lado, PK): acompanha as alterações dos parâmetros; ativar/desativar; desfazer incluído.
- **Perfil de uma linha:** clicar numa linha de uma estrada (lancil, bordo, valeta…; se houver várias no mesmo sítio, o painel pergunta qual); pontos de controlo { PK, Δz } com transição nas pontas; gráfico com a linha original e a ajustada (pontos arrastáveis), pendentes ao longo da própria linha, troços com água parada e pontos baixos; tabela com cotas e pendentes editáveis.
- O ajuste entra no cálculo da secção (`ctx.ajustes` em `seccao_geo`): o ponto da linha sobe/desce, o que está para fora vai atrás (o talude recalcula-se), o pavimento entre o eixo e a linha inclina-se. Chega à superfície, linhas, ligações, rotundas, drenagem e perfis.
- **Ver cotas e pendentes do pavimento:** só o eixo (só ver) e os bordos do pavimento (editáveis), com cotas e pendentes longitudinais, e transversais com distância e inclinação de cada lado (clicar muda a inclinação → cota do bordo); espaçados conforme o zoom; clicar num ponto muda a cota; clicar num troço muda a pendente (recalcula o ponto final ou o inicial). Grava como pontos de controlo no ajuste da linha (transição de 15 m).
- **Rotundas e ligações na mesma vista:** cotas e pendentes dos contornos e, nas rotundas, transversais radiais (anel → bordo exterior).
- **Pontos de controlo** (ajuste `tipo: "ponto"`): clicar num ponto, troço ou transversal de uma rotunda/ligação muda a cota/pendente; fica um ponto com raio de influência (10 m; Δz máximo no ponto, esbate-se até zero), relativo ao centro da rotunda / ao cruzamento da ligação; editável em Ajustes → ✎ (Δz, raio). Junto às bocas dos ramos: preferir o perfil da linha da estrada.
- **A seguir:** mover pontos em planta (com a edição 2D); zonas (plano, pendente, cota fixa); edição 2D da diretriz para encaixes "à medida".

### Drenagem (Obra → Drenagem: `topo_drenagem.js` + `drenagem_geo.js`)
- **Coletores:** desenhados da cabeceira para jusante (cada clique uma caixa). **Caixas:** tampa (da superfície da obra ou do terreno; editável), profundidade (1,50 m por defeito), soleira calculada ou fixa.
- **Troços:** comprimento, inclinação imposta (negativa = a descer) ou calculada, DN. Cálculo **da cabeceira para jusante** ou **da entrega para montante**.
- **Entregas:** terminar em cima de uma caixa de outro coletor; queda na entrega; verifica se chega acima da soleira da recetora.
- **Sarjetas:** 0,70 m abaixo da rua por defeito, ligadas à caixa mais próxima (editável); inclinação da ligação verificada.
- **Perfil longitudinal** (SVG) e **verificação** (i mín./máx., contrapendente, recobrimento, profundidade); opções editáveis.
- **Pendentes (para onde corre a água):** setas por triângulo na direção da maior pendente, com cor por classe (< 0,5 % vermelho, até 2 % amarelo, até 5 % verde, mais azul; limites editáveis) e o valor com zoom; fonte: obra, terreno ou superfície em edição.
- **Valetas:** como os coletores, sem caixas; fundo a 0,30 m do projeto por defeito; implantação de X em X m (10 m por defeito) com o fundo interpolado.
- **Entrega em caixas do levantamento:** pontos com os códigos das opções ("CX, CAIXA, PV"); a cota do ponto é a soleira ou a tampa menos a profundidade medida.
- **Implantação:** CSV (caixas e sarjetas com Z = soleira, valetas de X em X m; tabela dos troços) e DXF por sistema; **DXF da planta** com toda a drenagem (setas, caixas com T/S, sarjetas, valetas, etiquetas rodadas). Guardado em `obra.json` (`drenagem`); desfazer incluído.

## Biblioteca (`regras.html`, `biblioteca.py`)

Modos: **Códigos de pontos · Estilos · Blocos · Camadas · Desenho**. Cada modo mostra só o que lhe interessa.
- **Camadas padrão** (`camadas` na biblioteca: nome, cor, tipo de linha, descrição):
  - na primeira vez, preenchidas com as camadas dos códigos (com a cor do estilo do ponto) e as do CAD, das cotas e das parcelas;
  - **no DXF da planta**, as camadas com estes nomes saem com a cor e o tipo de linha de lá (as do CAD do projeto, com estilo próprio, ganham);
  - os campos "Camada" dos códigos, grupos e cotas sugerem-nas.
- **Blocos unificados:** importados de DXF ou criados no CAD, com miniatura, origem e onde são usados. Servem de símbolo de ponto e no CAD (ao inserir, copiam-se para o projeto).
- **Estilos de ponto:** X, cruz, círculo, bloco, X + bloco, sem símbolo.
- **Etiquetas como atributos de bloco** (Desenho → opção; desligada por omissão): no DXF dos pontos, em vez de textos
  soltos, cada ponto leva um bloco `VERTICE_PONTO` com os atributos NUMERO, COTA, CODIGO, DESCRICAO e ORIGEM — os da
  etiqueta da regra visíveis (pela ordem dela), os outros invisíveis. Editam-se no ZWCAD (ATTEDIT/BATTMAN) e
  extraem-se em tabela; a cota 0 das etiquetas também se aplica.

## Idiomas e manual (`idioma.py`, `idioma.js`, `idioma_extrair.py`, `idiomas/`, `manual.html`, `manual/`) — passos 1 a 6 de 6

- **Idiomas da interface**: português de Portugal (origem), português do Brasil, inglês e espanhol. Escolhe-se no Início
  (ao lado dos botões) ou na janela **Sobre**; a página volta a abrir no idioma escolhido. A escolha fica em
  `%APPDATA%\Vertice\idioma.json`. Por omissão: numa instalação que já existia, pt-PT; numa nova, o idioma do Windows
  (pt-BR, inglês ou espanhol), senão pt-PT.
- **Tradução pela frase**: o texto escreve-se em pt-PT como sempre e passa por `t("frase", {marcador})` (`window.t` /
  `IDIOMA.t` no JS, `idioma.t()` no Python). Os dicionários `app/idiomas/{pt-BR,en,es}.json` têm a frase de origem e a
  tradução; sem tradução, aparece a origem. O HTML estático traduz-se enquanto a página é lida (o servidor dá
  `/api/idioma.js` com o idioma e o dicionário). Contexto opcional depois de `|` ("Cota|ferramenta").
- **Números e datas no ecrã** por idioma: vírgula decimal em pt-PT, pt-BR e es, ponto em inglês; PK `0+105.00` (pt-PT e
  en), `0+105,00` (es) e **estacas** `Est. 5 + 5,00` (pt-BR, de 20 m); datas dd/mm/aaaa (inglês aaaa-mm-dd). Os
  ficheiros de troca (CSV, TXT, LandXML, KML, JSON) ficam **sempre com ponto decimal**.
- **Extrator** (`python app\idioma_extrair.py [--escrever] <separador>`): junta as frases de cada separador e diz o que
  falta traduzir; o `test_idioma` falha se um separador já feito ficar com frases por traduzir ou marcadores trocados.
  Termos de cada idioma: `docs/glossario.md`.
- **Feito no passo 1**: o mecanismo, o seletor e o **Início** todo traduzido (com a barra dos separadores, o Sobre e as
  mensagens do servidor e da fila). Os outros separadores ficam em pt-PT até aos passos seguintes (Projeto e
  Visualizador, Gabinete, os restantes).
- **Feito no passo 2 — SIGEF** (origem em **pt-BR**): `sigef.html`, os `sigef*.js` (menos o `sigef_ia.js`),
  `servidao_geo`/`matricula_geo`/`notas_geo` e os `sigef*.py` passam por `IDIOMA.t` / `idioma.t` (no SIGEF sempre
  `IDIOMA.t`, porque há variáveis `t`; `nt("…")` marca as listas gravadas em pt-BR, traduzidas só ao mostrar). Em pt-PT e
  pt-BR a página fica letra a letra igual à de antes (o `pt-BR.json` não precisa das frases do SIGEF); inglês e espanhol
  traduzidos (cerca de 990 frases). Os números no ecrã seguem o idioma só em en/es (em pt-PT e pt-BR, `pt-BR`); os
  valores que voltam a ser lidos dos campos ficam em pt-BR. **Sempre em pt-BR**, seja qual for o idioma: a planilha,
  os memoriais, as plantas, o SIG-RI, os rascunhos das respostas às notas, o texto entre `[…]` dos campos vazios nos
  documentos e os exemplos (placeholders) dos campos. O `sistemas_coord.js` e o `perfil.js` (⚙) traduziram-se no passo 5; o `ia_pagina.js` fica em pt-PT (texto para as IAs).
- **Feito no passo 3 — Gabinete**: o `topo.html` (HTML e script), os 56 ficheiros JS que lá se carregam (`topo_*.js`,
  `*_geo.js` das estradas, secções, rotundas, ligações, drenagem e CAD; `parcela_divisao_geo`, `grupos_gestor`,
  `pontos_gestor`, `exportar_keypoints`, `transladar`…) e as mensagens de erro do `topo_api.py`, `referencias.py`,
  `estrada_dxf.py`, `perfis_dxf.py`, `dxf_importar.py`, `landxml_cmp.py` e `kml.py`, com cerca de 2 800 frases em pt-BR,
  inglês e espanhol (no pt-BR: Escritório, rotatória, greide, estaca, trecho, sarjeta/boca de lobo, salvar, excluir…).
  Plurais em frases inteiras; os `*_geo.js` têm um `IDIOMA` de recurso para correrem no node. Em pt-PT o Gabinete fica
  igual ao de antes. **Ficam sem tradução**: nomes de camadas e códigos (`ROT_*`, `QUEBRA`, `LIGACAO_SUPERFICIE`…), os
  comandos (L, M, PARCELA…), cabeçalhos e descrições dos pontos nos CSV e DXF exportados, "Início"/"Fim" do
  `estrada_geo`, o motivo das cópias de segurança e o registo do servidor. Os nomes por omissão (Parcela 3, Estrada 2…)
  nascem no idioma de quem os cria; os já gravados não mudam. Os PK no ecrã do Gabinete continuam no formato de hoje
  (as estacas de 20 m do pt-BR ficam para depois). No relatório, fora de pt-PT, a linha "Corte" perde só a cor.
- **Feito no passo 4 — GNSS, Redes e Voos**: `gnss.html`/`gnss.js`/`gnss_mapa.js`, `redes.html`/`redes.js`,
  `voos.html`/`voos.js`/`voos_plano.js` e as mensagens dos `gnss*.py`, `redes*.py` e `voos*.py` (erros, avisos, títulos
  das janelas do Windows), com cerca de 900 frases em pt-BR, inglês e espanhol (no pt-BR: baixar, salvar, arquivo,
  decolagem, município, estaca, planejar, vinculado…). O extrator passa a ler os `.py` com o `ast` (junta as frases
  partidas em várias linhas). Em pt-PT as três páginas ficam iguais às de antes. Os textos das zonas UAS e os nomes dos
  países ficam gravados em português e traduzem-se só ao mostrar. **Ficam sem tradução**: os `*_preparar.py` (consola),
  a tabela das coordenadas copiada, os nomes de ficheiros e pastas dos voos ("Parte", "coordenadas", `ESTADOS_TXT` dos
  CSV), a origem e a descrição ("vértice"/"irradiação") dos pontos enviados pelas Redes, os nomes dos sistemas de
  coordenadas e das FRZ. Os relatórios e as monografias ficam para o passo 6.
- **Feito no passo 5 — Projeto, Visualizador, Registo, Fotogrametria, Biblioteca e Layout**: `projeto.html`,
  `visualizador.html`, `registo.html`, `fotogrametria.html`, `regras.html`, `layout.html` e os seus scripts (`picker`,
  `projeto`, `camadas`, `correcao`, `corte`, `afinamento`, `horizontal`, `caixa`, `zona_keypoints`, `visualizador_*`,
  `registo*`, `trajetoria*`, `fotogrametria`, `voo_plano`, `layout`, `perfil`, `sistemas_coord`), e as mensagens dos
  `.py` correspondentes (`registo*`, `trajetoria*`, `afinar*`, `horizontal`, `fotogrametria`, `voo_plano`, `layout`,
  `perfil`, `arrumar`, `copias`, `modulos`, `nuvem_formatos`, `transladar`; no `projeto_dados.py` só as mensagens), com
  cerca de 1 780 frases em pt-BR, inglês e espanhol (no pt-BR: marcar pontos, registrar, trecho, controle, câmera,
  decolagem, alças…). O Potree (menus do 3D) não tem português: fora de pt-PT fica em inglês, ou em espanhol. Os
  títulos dos painéis do Visualizador e do Registo vêm de um `<template>` e traduzem-se ao clonar. Em pt-PT as seis
  páginas ficam iguais às de antes. **Ficam sem tradução**: os nomes dos códigos, camadas e estilos da biblioteca padrão
  (dados), a lista de origens dos pontos por omissão, o `motor_metashape.py` (corre dentro do Metashape, sem o
  `idioma.py`), o catálogo dos drones, os nomes dos sistemas de coordenadas, o `codigos.js` e o `ia_pagina.js`. Os
  nomes por omissão (Grupo 3, Corredor 2, Área 1, "(cópia)") nascem no idioma de quem os cria.
- **Feito no passo 6 — ficheiros produzidos**: relatórios do GNSS (triangulação e PPP), das Redes, da correção da
  trajetória, dos Voos e da comparação de pontos com a superfície; monografias das Redes (cabeçalhos, avisos e a nota
  por omissão, que nasce no idioma de quem cria a configuração); textos dos DXF dos perfis (guitarra, mapa de volumes,
  transversais), da rotunda e da comparação; nomes por omissão ("Rotunda", "Layout do Gabinete", "Superfície n" do
  LandXML). Os relatórios levam o `lang` e o separador decimal do idioma (`idioma.decimal()`, `idioma.lang_html()`).
  Cerca de 270 frases em pt-BR, inglês e espanhol. Em pt-PT os ficheiros ficam iguais aos de antes (comparados lado a
  lado). Um `|` que faça parte do texto (|w|, |Δi|) vai como valor de marcador, porque na frase marcaria o contexto
  (corrigidas também duas frases antigas do Gabinete que ficavam cortadas). **Ficam sem tradução**: os números dos DXF
  (sempre com ponto, como antes) e as coordenadas das monografias; o CSV da comparação (ficheiro de troca, igual em
  todos os idiomas: `;` e ponto decimal — antes do passo 6 tinha vírgula decimal); os nomes dos ficheiros; o SIGEF (sempre pt-BR); os textos simbólicos dos DXF do Gabinete (L=, i=,
  R=, DN); os relatórios do ODM e do Metashape; o que já está gravado (notas, avisos de sessões já processadas).
- **Manual do utilizador** (`manual.html`): botão **?** à direita dos separadores, abre o capítulo da página onde se está.
  Capítulos em Markdown, `app/manual/<idioma>/<capítulo>.md`, listados em `app/manual/capitulos.json`; sem tradução
  aparece o de pt-PT com uma nota. Para já, os capítulos do Início, do Projeto, do Visualizador, do Registo, do Gabinete, da Biblioteca, do Layout, do SIGEF, da Fotogrametria, do GNSS, das Redes e do Planeador de Voos nos quatro idiomas.

## Pendentes e ideias

1. **Testar numa obra real** do princípio ao fim (o instalador 0.8.3 já foi gerado).
2. **Idiomas e manual** — em curso: passos 1 (mecanismo, Início) e 2 (SIGEF) feitos, com os seus capítulos; seguem-se os outros separadores e capítulos (desenho em `docs/superpowers/specs/2026-12-16-idiomas-manual-design.md`).
3. CADCraft.

## Como separar os chats

Anexar **sempre** esta folha **e o app atual completo**.

| Chat | Tema | Ficheiros principais |
|---|---|---|
| **1. Processamento e fotogrametria** | nuvens, classificação, ODM/Metashape | `processar.py`, `afinar*.py`, `keypoints.py`, `fotogrametria.*`, `motor_metashape.py` |
| **2. Visualizador** | pick, pontos e grupos no 3D, cortes, solo | `picker.js`, `visualizador.html`, `visualizador_*.js`, `corte.js`, `horizontal.*`, `afinamento.js` |
| **3. Projeto e Biblioteca** | projetos, importação, grupos, KML, biblioteca | `projeto.html`, `projeto_dados.py`, `grupos.py`, `grupos_gestor.js`, `kml.py`, `regras.html`, `biblioteca.py` |
| **4. Superfície, CAD e cotas** | superfícies, pontos, CAD, cotas, parcelas, análise, perfis, relatórios, histórico | `topo.html`, `topo_*.js`, `cad_geo.js`, `topo_api.py`, `landxml_cmp.py`, `geometria_dxf.py`, `perfis_dxf.py`, `topo.py` |
| **5. Obra** | estradas, secção tipo, rotundas, ligações, implantação | `estrada_geo.js`, `topo_estradas.js`, `seccao_geo.js`, `topo_seccao.js`, `rotunda_*`, `ligacao_geo.js`, `topo_ligacoes.js`, `topo_obra.js`, `topo_implantacao.js` |
| **6. Instalação e marca** | instalador, portátil, janela, Sobre | `vertice.iss`, `montar_portatil.bat`, `Vertice.bat`, `migrar_para_vertice.bat`, `janela.py`, `sobre.js` |

**Frase para começar cada chat:**
> Continuamos o Vértice. Segue a folha-resumo e o app atual completo (zip da pasta app). Quero agora [pedido].
