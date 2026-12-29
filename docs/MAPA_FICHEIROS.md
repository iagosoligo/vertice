# Mapa dos ficheiros (pasta `app`)

*Para encontrar o ficheiro certo sem abrir tudo. Tamanho aproximado em kB. Os `*_geo.js` não têm dependências e testam-se com `node`. Atualizar quando se acrescentam ficheiros.*

## Arranque, servidor e instalação

| Ficheiro | kB | O que faz |
|---|---|---|
| `janela.py` | 8 | Abre o Vértice numa janela própria do Windows. |
| `servidor.py` | 56 | Servidor local do programa de nuvens de pontos. |
| `iniciar.bat` | 0 | abre o programa de nuvens de pontos |
| `Vertice.bat` | 0 | abre o Vertice a partir da copia portatil. |
| `montar_portatil.bat` | 3 | cria a copia portatil do Vertice, que corre noutro |
| `limpar_antigos.bat` | 0 | Apaga da pasta app os ficheiros que o programa ja nao usa (editores antigos e zips de atualizacoes). |
| `vertice.iss` | 8 | instalador do Vértice (Inno Setup 6) |
| `barra.js` | 5 | Barra de cima igual em todas as páginas (Início · Projeto · Visualizador · Superfície · Fotogrametria · Voos · Biblioteca); leva o projeto ou a nuvem de página em página e põe a cinzento o que precisa de projeto. Carrega-se logo a seguir ao `</header>`. |
| `layout.html` / `layout.js` | 4 / 40 | Página Layout: editor de folhas de impressão em SVG (escolher por grupos, mover, escalar, propriedades, texto/retângulo/linha/imagem, desfazer, PDF e DXF). |
| `layout.py` | 20 | Layouts: guardar/abrir/apagar em `<projeto>\layouts\`, PDF (o SVG da página pelo Edge/Chrome) e DXF (folha em mm, vistas cortadas pela moldura); o desenho do Gabinete ou do SIGEF para as vistas e a vista nova; rotas `/api/layout/...`. |
| `saidas.js` | 10 | Menu "Saídas" na barra de cima (Superfície, Visualizador, Projeto): lista das exportações de cada página; abre o painel do botão e carrega nele, ou diz o que falta. Para uma saída nova, acrescentar uma linha em `LISTAS`. |
| `sistemas_coord.js` | 2 | Lista comum dos sistemas de coordenadas de um projeto (Portugal e Brasil) e as `<option>` do seletor (Início, Projeto, SIGEF): `window.SISTEMAS_COORD`. |
| `transladar.js` | 7 | Janela "Transladar" (Gabinete, painel dos Pontos; SIGEF, pt-BR): ΔE/ΔN/ΔH ou pela base corrigida, que pontos, desenho, SIGEF; depois recarrega e mostra o aviso com "Desfazer". |
| `transladar.py` | 5 | Transladar no servidor (`/api/projeto/transladar`, `/info`): pontos, desenho CAD da obra e SIGEF (vértices, servidões), com cópia de segurança antes. |
| `sobre.js` | 5 | Janela "Sobre" (botão ⓘ ao lado do nome, em todas as páginas): abre sozinha só na primeira vez (`sobre_visto` no `config.json`); contactos em `CONTACTO`. |
| `../LICENSE`, `../LEIAME.md` | — | Na raiz do repositório: texto da GNU AGPL-3.0 e o resumo da licença com as licenças de terceiros. |
| `estilo.css` | 13 | ===================================================================== Vértice: estilos partilhados por todas as páginas ------------------------------ |
| `janelas.css` | 10 | ===================================================================== janelas.css: janelas e painéis flutuantes com o mesmo aspeto ------------------- |
| `subabas.js` | 4 | Sub-separadores (abas dentro dos painéis). |
| `idioma.py` | 8 | Idiomas: idioma escolhido (`%APPDATA%\Vertice\idioma.json`, omissão), `t()` pela frase, `num`/`pk`/`data`/`data_hora`, rotas `/api/idioma` e `/api/idioma.js`. |
| `idioma.js` | 7 | O mesmo no browser (`window.IDIOMA`, `window.t`): tradução do HTML estático enquanto a página é lida, `IDIOMA.mudar`, `IDIOMA.seletor`. Carregado no `<head>` de cada página, depois do `/api/idioma.js`. |
| `idioma_extrair.py` | 6 | Junta as frases de `t()` e do HTML por separador (`FICHEIROS`) e acrescenta as que faltam aos dicionários (`--escrever`). |
| `idiomas/` | — | Dicionários `pt-BR.json`, `en.json`, `es.json` (frase de origem → tradução). Termos: `docs/glossario.md`. |
| `escolha.js` | 2 | `ESCOLHA(texto, botoes)`: pergunta com botões que dizem o que fazem; Cancelar e Esc devolvem `null`. `PEDIR(titulo, campos)` e `PEDIR.um(titulo, valor)`: escrever valores (em vez de `prompt()`). `APAGADO(texto, desfazer, vale)`: aviso com Desfazer; no Gabinete usar `HISTORICO.apagar(texto, fn)`, no SIGEF `SIGEF_PAGINA.apagado(texto)`. Carregado em quase todas as páginas. |
| `manual.html` / `manual.js` | 3 / 3 | Manual do utilizador (botão ? do `barra.js`): capítulos de `manual/capitulos.json`, texto de `manual/<idioma>/<id>.md`. |
| `manual_md.js` | 4 | Markdown simples → HTML, com todo o texto escapado (testado em `testes/manual.test.js`). |
| `manual/` | — | Capítulos do manual por idioma (`pt-PT/`, `pt-BR/`, `en/`, `es/`) e `capitulos.json` (id, título e páginas de cada um). |
| `copias.py` | 5 | Cópias de segurança automáticas dos projetos. |

## Página Nuvens/Projeto e Biblioteca

| Ficheiro | kB | O que faz |
|---|---|---|
| `inicio.html` | 53 | Página: Vértice |
| `projeto.html` | 61 | Página: Projeto · Vértice |
| `projeto.js` | 12 | Carrega as nuvens (uma ou um projeto) e controla cada camada (v0.3) |
| `projeto_dados.py` | 41 | Onde vivem os dados de cada projeto e a base de pontos do projeto ==================================================================================== |
| `arrumar.py` | 10 | "Juntar tudo na pasta do projeto": copia nuvens e ficheiros soltos para a pasta do projeto. |
| `grupos.py` | 18 | Grupos de pontos de um projeto (à maneira dos Point Groups do Civil 3D) ============================================================================== |
| `pontos_gestor.js` | 17 | Gestor de pontos de um projeto, comum ao Projeto e ao Gabinete: lista com procura, importar CSV com pré-visualização, digitar, editar, apagar, exportar CSV. `GestorPontos(caixa, opcoes)`. |
| `grupos_gestor.js` | 24 | Gestor de grupos de pontos (comum ao Projeto, ao Gabinete e ao visualizador; `ativos()` opcional): condições, zona, estilos, pré-visualização. |
| `kml.py` | 10 | Exportar um projeto para KML (Google Earth) ==================================================== Leva, em pastas: - os pontos do projeto (todos, ou po |
| `regras.html` | 65 | Página: Biblioteca · Vértice |
| `biblioteca.py` | 20 | Biblioteca de códigos (versão 2): códigos de pontos, estilos, blocos, camadas padrão e desenho. |

## Visualizador 3D (Potree) e processamento de nuvens

| Ficheiro | kB | O que faz |
|---|---|---|
| `visualizador.html` | 10 | Página: Vértice |
| `picker.js` | 67 | Ferramenta de pick de pontos codificados para o Potree |
| `codigos.js` | 0 | Atalhos de teclado do picker. |
| `camadas.js` | 6 | Mostra os keypoints já gerados por cima das nuvens (v0.3) |
| `caixa.js` | 9 | Caixa de corte 3D (v0.1) |
| `zona_keypoints.js` | 12 | Camadas → "Keypoints de uma zona": zona por polígono desenhado na nuvem ou pela planta da caixa de corte; pede os keypoints só dessa zona e recarrega a lista. |
| `exportar_keypoints.js` | 11 | Exportar keypoints em CSV/TXT (colunas, separador, numeração, cabeçalho): janela comum do Visualizador (Camadas) e do Gabinete (botão nas Superfícies); `converterKeypoints` testável com node |
| `registo.js` | 34 | Separador Registo por grupos (como os clusters do FARO): árvore com arrastar e largar, Registar o grupo (aproximado, nuvem-a-nuvem, pontos em comum, georreferenciar), estado/tensões/voltar a antes por grupo, mover à mão e ICP, gravar (matriz por nuvem, sem mexer nos ficheiros). Expõe `window.REGISTO` (ensaios). |
| `registo_geo.js` | 9 | Geometria do registo (testável com node): matrizes rígidas, ajuste por pares (translação, rumo, 6 graus/Horn), resíduos, quaternião para o Potree. |
| `registo.py` | 15 | Servidor do registo (`/api/registo/...`): `registo.json` do projeto, gravação da nuvem transformada (PDAL; untwine nas grandes) e ICP, em segundo plano. |
| `registo_bloco.py` | 15 | Ajuste em bloco: medir os pares sobrepostos por ICP (pose relativa + informação) e ajuste por mínimos quadrados de todas as nuvens com pares, pontos de controlo e de ligação; validação, σ0, precisões, Huber, inclinação aparente. |
| `registo_grosseiro.py` | 10 | Alinhamento grosseiro automático (nuvens niveladas): mapas em planta de estruturas verticais e alturas, correlação normalizada por FFT para cada rumo, confiança e candidatos, Z pelo chão. |
| `registo_seccao.js` | 25 | Modo registo: cores por nuvem e pontos finos nas outras; secção vertical / fatia horizontal numa janela 2D (zoom, medir, mover a nuvem ativa ou o grupo na secção, cor pela distância). Expõe `window.REGISTO_SECCAO`. |
| `registo_trocos.py` | 11 | Partir uma leitura SLAM em troços pelo tempo (GpsTime), para a deriva: planear os cortes pelo caminho estimado, gravar os troços numa só leitura da nuvem (writers.copc ou untwine) e dizer em que troço fica cada ponto marcado (`/api/registo/trocos/...`). As juntas entram no ajuste em `registo_bloco.py`. |
| `registo_seccao.py` | 6 | Secções finas para o registo (`/api/registo/seccao`): lê as nuvens já com a matriz do registo, por troços de 5 m na vertical, em paralelo. |
| `registo.html` | 10 | Separador Registo: o 3D do visualizador com os sub-separadores Registo e Trajetória no trilho (mesmos scripts e mais o `trajetoria.js`). |
| `trajetoria.js` | 24 | Registo › Trajetória: leitura, preparar, pontos da estação (CSV), marcar alvos com escolha da passagem, calcular (EMQ, avisos, gráfico), aplicar e abrir o relatório; caminho e alvos desenhados por cima do 3D. Expõe `window.TRAJETORIA` (ensaios). |
| `trajetoria_mapa.js` | 11 | Registo › Trajetória: janela flutuante com os pontos da estação sobre o satélite (cor pelo papel), o caminho georreferenciado depois de calcular e clicar para escolher o ponto ao marcar. Expõe `window.TRAJETORIA_MAPA` (ensaios). |
| `trajetoria.py` | 16 | Servidor da Trajetória (`/api/trajetoria/...`): `trajetorias.json`, preparar o caminho (cache `.caminho.npz`), passagens de um ponto, calcular, aplicar (nuvem corrigida nova por blocos + untwine, acrescentada ao projeto) e abrir o relatório. |
| `trajetoria_calc.py` | 11 | Motor da correção da trajetória (numpy/scipy, testável só com arrays): passagens no tempo, encaixe rígido, ajuste conjunto rígido + deriva no tempo (nós, suavidade, Huber), corrigir pontos. |
| `trajetoria_espaco.py` | 12 | Correção pelo espaço (SLAM que fechou o percurso; numpy/scipy, testável com arrays): encaixe + campo D(E, N) numa grelha, pelos alvos e por encostos ponto-plano a nuvens de referência (pesos por célula, Huber, tensão), `planos`, `rarear` e `coerencia` (a mesma superfície noutra passagem). |
| `trajetoria_relatorio.py` | 7 | Relatório HTML/PDF da correção da trajetória (resumo, EMQ antes/depois, tabela por alvo, gráfico, avisos). |
| `registo_icp.py` | 12 | ICP ponto-a-plano multiescala (numpy/scipy): leitura da zona de sobreposição, graus de liberdade (translação/rumo/6), pesos robustos, direções mal determinadas. `icp()` testa-se só com arrays. |
| `corte.js` | 35 | Janela auxiliar de perfil (v0.4: pontas arrastáveis na janela e no 3D em vista Planta) |
| `pilhas.js` | 36 | Pilhas de madeira: janela com pilhas e colunas, contorno por cima do perfil (`corte.extra`), 3D, guardar e exportar. `window.PILHAS` |
| `eixo_geo.js` / `eixo_nuvem.py` | 6 / 6 | Eixo de um perfil em polilinha: distância e afastamento, paralelas, dobrar o contorno pela curva; no servidor, também a leitura da faixa (`Curva`). |
| `pilhas_geo.js` | 9 | Contas das pilhas (sem DOM): área, altura, resumo com subtotais, mudança de eixo, contorno sugerido. |
| `pilhas.py` | 27 | `/api/pilhas/` ler, gravar, exportar (Excel escrito à mão, DXF, relatório com imagens da nuvem), abrir; `projetos/<id>/pilhas.json`. |
| `horizontal.js` | 41 | Corte horizontal para pickar (v0.2) |
| `horizontal.py` | 24 | Corte horizontal: os pontos de uma zona entre duas alturas, vistos de cima. |
| `planta_nuvem.py` | 19 | Planta para o CAD a partir do corte horizontal: GeoTIFF em blocos + .tfw/.vrt, DXF com imagens e paredes, ficha `planta.json`; fachadas e cortes verticais (`gerar_vertical`); rotas `/api/planta/gerar`, `vertical`, `lista`, `linhas`, `pasta`. |
| `orto_cad.py` | 14 | Ortofoto do Gabinete para o CAD: blocos JPEG + `.jgw` + DXF ou um só GeoTIFF < 4 GB; classe `Fonte` (máscaras, resolução, zona); rotas `/api/ortocad/info`, `gerar`, `estado`, `cancelar`, `pasta`. |
| `orto_nuvem.py` | 24 | Ortofoto tirada da nuvem no Gabinete: leitura por quadrados (`Nuvens`, `grelhas`, `_foto`), realce, linhas, GeoTIFF em blocos + DXF, ficha em `plantas/`; rotas `/api/ortonuvem/gerar`, `estado`, `cancelar`. |
| `linhas_terreno.py` | 20 | Contas das linhas salientes numa grelha: `curvatura`, `arestas` (cristas seguidas e afinadas no perfil), `edificios`, `realce` (sombra e traço). |
| `paredes_nuvem.py` | 19 | Paredes de uma fatia da nuvem em polilinhas (numpy/scipy, testável sem servidor): `detetar(x, y, z)` (retas, círculos e arcos); `arestas(u, v, prof)` de uma fachada. |
| `afinamento.js` | 37 | Afinar e corrigir o solo numa zona, com pré-visualização (v0.1) |
| `afinar.py` | 12 | Afina a classificação de solo de uma nuvem COPC já processada. |
| `afinar_zona.py` | 5 | Pré-visualização do afinamento (e das correções manuais) numa zona. |
| `correcao.js` | 15 | Correção manual da classificação de solo (v0.1) |
| `correcoes.py` | 3 | Correções manuais da classificação de solo, desenhadas no visualizador. |
| `aplicar_correcoes.py` | 2 | Grava as correções manuais da classificação dentro da nuvem COPC. |
| `visualizador_grupos.js` | 7 | Grupos de pontos no visualizador 3D (mostrar, filtrar, selecionar). |
| `visualizador_paineis.js` | 7 | Painéis laterais do visualizador 3D. |
| `processar.py` | 45 | Prepara uma nuvem de pontos para o visualizador (ruído, solo, COPC; `--sem-classificar` só COPC). |
| `nuvem_formatos.py` | 7 | Formatos de nuvens além de LAS/LAZ (E57, PTX, PTS, PLY, PCD, XYZ/TXT/CSV): converte para um LAZ temporário antes do `processar.py`; colunas dos ficheiros de texto. |
| `fila.py` | 11 | Fila de processamento (`/api/fila…`): várias nuvens uma de cada vez, gravada em `app\fila.json`, retoma ao arrancar, pausa, reordenar; impede a suspensão do Windows enquanto há trabalho. Ligada em `servidor.criar_servidor`. |
| `keypoints.py` | 15 | Gera model keypoints do solo (classe 2) de uma nuvem COPC. |

## Fotogrametria

| Ficheiro | kB | O que faz |
|---|---|---|
| `fotogrametria.html` | 40 | Página: Fotogrametria · Vértice |
| `fotogrametria.js` | 67 | Interface do separador Fotogrametria (fotos do drone, processamento, ortofoto e MDS). |
| `fotogrametria.py` | 92 | Separador Fotogrametria: das fotos do drone à nuvem, ortofoto e MDS. |
| `motor_metashape.py` | 17 | Motor Metashape do separador Fotogrametria. Corre DENTRO do Metashape Professional (usa a licença ativada nesse computador), lançado pelo Consultop: |
| `alvo_centro.py` | 6 | Centro de um alvo de xadrez nas fotos do drone, abaixo do píxel. |
| `voo_plano.js` | 42 | Interface do planeamento de voo (Fotogrametria > Planear). |
| `voo_plano.py` | 65 | Planeamento de voo (separador Fotogrametria > Planear). |

## Planeador de Voos (preparar e planear voos por blocos)

| Ficheiro | kB | O que faz |
|---|---|---|
| `voos.html` | 13 | Página: Planeador de Voos · Vértice (sub-separadores Preparação e Plano de voo, mapa, árvore de blocos e voos, detalhes). |
| `voos.js` | 134 | Interface do separador Voos: mapa próprio em Web Mercator (satélite/OSM, limites, zonas UAS, linhas elétricas do OSM com avisos no voo), desenho e edição do eixo e das áreas (polígono, retângulo, encaixe, dividir por uma reta), voos já voados (verde, contagem por bloco, linhas executadas que marcam os voos que atravessam), voos a partir de formas (ficheiro ou CAD), importar os planos da Fotogrametria, listas, gravação, sub-separadores, ligação a um projeto do Vértice. Expõe `window.VOOS` (ensaios e ganchos do `voos_plano.js`: desenhar por cima, rato no mapa, mudanças). |
| `voos_geo.js` | 12 | Geometria das ferramentas de desenho do Planeador (sem dependências; testável com node): encaixe nos vértices e lados, dividir uma área ou um eixo por uma reta, reta recortada ao ecrã, linhas elétricas perto de um voo e da descolagem, voos que uma linha executada atravessa ou acompanha. `window.VOOS_GEO`. |
| `voos_plano.js` | 30 | Sub-separador Plano de voo: parâmetros do plano do voo escolhido, resultado, descolagem e pontos de apoio no mapa, exportar para a pasta do voo. |
| `voos.py` | 42 | Servidor do separador Voos (`/api/voos/...`): projeto numa pasta (`vertice_voos.json`), pastas de blocos e voos, KML e CSV, importação (KML, KMZ, SHP, GeoJSON, GPKG), concelhos e zonas UAS por onde passa cada voo (corredor ou área); formas para voos (`/api/voos/formas`: ficheiro, DXF ou CAD do projeto ligado); planos da Fotogrametria (`/api/voos/planos-fotogrametria`); plano de cada voo (`/api/voos/plano/...`: sistema automático ou do projeto ligado, motor do `voo_plano.py`); caminhos longos (`caminho_longo_voos`). |
| `voos_relatorio.py` | 19 | Relatório do planeamento de um bloco (`/api/voos/relatorio`): HTML com as imagens do mapa que o `voos.js` tira (`fotografar`) e PDF pelo Edge/Chrome sem janela. |
| `voos_energia.py` | 4 | Linhas elétricas do OSM para o Planeador (`/api/voos/energia`, `/api/voos/energia/descarregar`): Overpass por bloco, classes por tensão, só o que fica perto dos voos, ficheiro `linhas_eletricas_osm.json` na pasta do projeto. |
| `voos_zonas.py` | 23 | Zonas UAS por país do Planeador: fontes (`voos_fontes_zonas.json`), um ficheiro por país em `voos_dados\`, leitores ED-269 e ED-318, zonas por caixa, Brasil (GeoAISWEB do DECEA + FRZ da ICA 100-40/2026 calculadas por aeródromo e heliponto) e a altura do voo contra as zonas. |
| `voos_limites.py` | 6 | Limites por país do Planeador: CAOP em Portugal; no Brasil a malha municipal do IBGE (`limites_br.gpkg`, mesmo esquema da CAOP: UF e municípios), descarregada da API de malhas. |
| `voos_fontes_zonas.json` | 2 | Lista das fontes de zonas UAS por país (país, entidade, endereço, formato, licença). |
| `voos_preparar.py` | 6 | Gera `voos_dados\`: `caop.gpkg` (CAOP da DGT, simplificada, WGS84) e `geozonas_anac.json` (zonas UAS da ANAC, ED-269); `--brasil`: `limites_br.gpkg` (IBGE). |

## GNSS (pós-processamento estático; fase 1)

| Ficheiro | kB | O que faz |
|---|---|---|
| `gnss.html` | 4 | Página: GNSS · Vértice (sessões à esquerda, mapa ao centro, cabeçalho, estações e descargas à direita). |
| `gnss.js` | 64 | Interface do separador GNSS: importar RINEX (vários), papel (base/rover), cabeçalho, verificação (gráfico, períodos), satélites × tempo com cortes, estações, descarregar, opções de processamento, base, PPP (convergência), comparação com o IBGE-PPP, rovers (ponto, tabela dos pontos, coordenada da base), levantamentos RTK e pontos finais (exportar, enviar). `window.GNSS` |
| `gnss_mapa.js` | 7 | Mapa de satélite (Esri) do GNSS: sessões e estações RBMC/ReNEP, zoom, deslocar, clicar numa estação. `window.GNSS_MAPA` |
| `gnss_geo.js` | 2 | Contas do mapa do GNSS (Web Mercator normalizado, enquadrar), sem DOM; testável com node. |
| `gnss.py` | 21 | Servidor do separador GNSS (`/api/gnss/...`): `projetos/<id>/gnss/gnss.json`, importar (vários; rovers sugeridos), sessão (opções, IBGE-PPP, papel, coordenada para os rovers), verificar, descarregar, processar, PPP, rover, relatório, apagar; RTK (importar, ligar, apagar, relatório) e saídas. |
| `gnss_coord.py` | 2 | Geodésicas ↔ cartesianas (GRS80), distância, dia do ano, semana GPS, GMS. |
| `gnss_rinex.py` | 9 | Leitor de RINEX 2.11/3.x (gz, zip, Hatanaka com o crx2rnx): cabeçalho, início/fim, épocas, intervalo, sistemas. |
| `gnss_estacoes.py` | 6 | Estações RBMC (descritivos PDF do IBGE → `gnss_dados/rbmc.json`) e ReNEP (`gnss_renep.json`); as mais próximas. |
| `gnss_renep.json` | 16 | As 46 estações da ReNEP (tabela oficial da DGT, conferida), com o referencial de cada uma. |
| `gnss_descargas.py` | 6 | Que ficheiros cobrem uma sessão (RBMC diários, ReNEP horários, efemérides, ANTEX) e descarga para a cache. |
| `gnss_preparar.py` | 5 | Prepara o GNSS num computador: RTKLIB-EX e crx2rnx em `gnss_bin/`, ANTEX, lista da RBMC, VEMOS2022. |
| `gnss_vemos.py` | 4 | Velocidades do VEMOS2022 (grelha de 1°, bilinear) e épocas: levar coordenadas entre 2000,4 e a época da observação. |
| `gnss_rtklib.py` | 20 | Vetores com o `rnx2rtkp`: juntar/cortar/reduzir RINEX 3, `.conf` (antena da base à mão), ler o `.pos` (covariâncias), ANTEX, DGPS de confirmação e sinal médio. |
| `gnss_ajuste.py` | 3 | Ajuste MMQ da base pelos vetores: média pesada, σ₀, χ², resíduos normalizados, estação que puxa. |
| `gnss_base.py` | 11 | Processar a base: validar, recusar se a antena se mexeu, opções e janela, épocas (RBMC), vetores, ajuste (precisões a priori realistas), projeção, antes × depois → `sessao.base`. |
| `gnss_opcoes.py` | 9 | Opções de processamento da sessão (também os cortes de satélites): validar, regras do Automático (só GPS; ionosfera/troposfera pelo comprimento do vetor; intervalo), janela, altura (ARP, centro de fase, inclinada, PCO à mão). |
| `gnss_verificar.py` | 9 | Verificação dos dados: posição simples ao longo da sessão, antena parada ou não (limites que crescem com o ruído), períodos parados, falhas, satélites. |
| `gnss_satelites.py` | 6 | Mapa satélites × tempo de uma sessão (sinal por coluna, saltos de ciclo pelo LLI ou pela combinação livre da geometria), com cache em `gnss/satelites/`. |
| `gnss_partes.py` | 4 | Controlo por partes: a sessão calculada em 2 ou 3 pedaços com as opções do resultado (triangulação ou PPP) e a diferença de cada um. |
| `geoide.py` | 9 | Altitude = h − ondulação: hgeoHNOR2025/2020 (IBGE) e GeodPT08 (DGT); preparar as grelhas (`gnss_dados/geoide/*.npz`), interpolar e σ. |
| `gnss_rede.py` | 14 | Ajuste em rede de várias bases: pares simultâneos, vetores curtos independentes, o mesmo marco em dias diferentes, MMQ com as estações fixas, aceitar e voltar atrás. |
| `gnss_sugestoes.py` | 9 | Satélites suspeitos pelos resíduos do RTKLIB (`.stat`), cortes sugeridos e comparação com/sem eles. |
| `gnss_vizinhas.py` | 6 | Correção do PPP em SIRGAS2000 pelas RBMC vizinhas (PPP do dia inteiro de cada uma, oficial − PPP, só em planta), com cache. |
| `gnss_bancada.py` | 7 | Bancada de validação (linha de comandos): estações RBMC como pontos desconhecidos, várias durações, erro contra a coordenada oficial, CSV. |
| `gnss_rtk.py` | 13 | Fase 4: ler o CSV dos RTK (coletora ou simples), agrupar pela base, ligar à base processada, Δ = base corrigida − base do RTK e pontos transladados. |
| `gnss_saidas.py` | 5 | Fase 4: pontos finais (bases, rovers, RTK) com o método do SIGEF e os σ; exportar CSV/TXT, enviar para os pontos do projeto e para o SIGEF. |
| `gnss_rover.py` | 12 | Fase 3: pontos do rover contra a base do utilizador: sugerir a base ao importar, coordenada da base (triangulação/PPP/IBGE-PPP), vetor com confirmação pelo DGPS → `sessao.rover`, ponto = base + vetor. |
| `gnss_referenciais.py` | 3 | Helmert de 14 parâmetros: ITRF2020 → SIRGAS2000 (VEMOS + ITRF2000) e → ETRF2000; região do PPP. |
| `gnss_ppp.py` | 9 | Base por PPP: produtos do IGS, RTKLIB, opções e janela, convergência, referenciais, antes × depois, triangulação − PPP → `sessao.ppp`. |
| `gnss_relatorio.py` | 20 | Relatório HTML A4 do processamento da base e dos pontos do rover (`/api/gnss/relatorio`). |

## Redes (ajustamento de poligonais e redes por MMQ)

| Ficheiro | kB | O que faz |
|---|---|---|
| `redes.html` | 5 | Página: Redes · Vértice (redes à esquerda, opções, ajuste, pontos e caderneta ao centro, esquema à direita). |
| `redes.js` | 26 | Interface do separador Redes: pontos conhecidos, caderneta (colar da folha), CSV em duas fases, ajustar, desligar suspeitas, congelar, exportar, enviar, relatório; esquema em canvas. `window.REDES` |
| `redes.py` | 17 | Servidor do separador Redes (`/api/redes/...`): `projetos/<id>/redes/redes.json`, validar, importar .fbk/CSV, ajustar, congelar, exportar, enviar para os pontos, relatório. |
| `redes_ajuste.py` | 29 | Ajuste MMQ: unidades, médias CE/CD, fator de escala, aproximadas por consenso, planimetria 2D, altimetria 1D, σ₀/χ²/w/elipses. |
| `redes_ler.py` | 7 | Leitores: caderneta do Civil 3D (.fbk) e CSV/TXT de observações (separador e colunas adivinhados). |
| `redes_monografias.py` | 17 | Monografias dos vértices: páginas (σ, PK pelo eixo, fotografias por nome), fotografias reduzidas, ortofoto da Esri, HTML A4. |
| `redes_relatorio.py` | 11 | Relatório HTML A4 do ajuste, com o esquema da rede em SVG. |

## Ligação às IAs (MCP)

| Ficheiro | KB | O que faz |
|---|---|---|
| `ia.py` | 18 | Servidor da ligação às IAs (`/api/ia/...`): lista das ferramentas (ler / editar / confirmar), chave e porta em `%APPDATA%\Vertice\ia_ligacao.json`, leituras no servidor (projetos, pontos, imóvel e parcelas gravados) e ponte para a página aberta do projeto (fila de pedidos por página). |
| `vertice_mcp.py` | 6 | Servidor MCP (stdio, JSON-RPC, só biblioteca padrão) que a aplicação de IA arranca; passa cada chamada a `/api/ia/executar`. |
| `ia_pagina.js` | 3 | Lado da página: pergunta ao servidor se há pedidos, executa-os com as ações registadas e mostra "IA ligada". `window.IA_PAGINA` |
| `sigef_ia.js` | 9 | Ações do SIGEF para a IA (imóvel, criar parcela, preencher, confrontantes, vértices, códigos e apagar com confirmação). |
| `topo_parcelas_ia.js` | 3 | Ações das parcelas do Gabinete para a IA (listar, criar pelos pontos). |

## SIGEF (imóveis rurais, INCRA, Brasil)

| Ficheiro | kB | O que faz |
|---|---|---|
| `sigef.html` | 8 | Página: SIGEF · Vértice (credenciado e imóvel à esquerda, mapa, parcela/vértice/certificada à direita). Textos em português do Brasil. |
| `sigef.js` | 56 | Interface: mapa próprio no sistema do projeto, nova parcela por cliques, tabela dos vértices, atribuir códigos, confrontantes e tipo de limite por lado (ferramenta Confrontante), parcelas certificadas (com encaixe nos vértices delas, memorial e pontos), desfazer. Expõe `window.SIGEF` (ensaios) e `window.SIGEF_PAGINA` (para o `sigef_incra.js`). |
| `sigef_incra.js` | 10 | Pesquisa no INCRA (caixa no mapa), "Certificadas nesta área" e fundo de satélite (Esri, polinómios de `/api/plano/geo`). Usa `window.SIGEF_PAGINA` do `sigef.js`. |
| `sigef_cartorios.js` | 6 | SIGEF: botão 🔍 nos campos de CNS (imóvel e confrontantes) e diálogo de pesquisa de cartórios; não mexe no `sigef.js` (observador). |
| `sigef_cartorios.py` | 6 | SIGEF: pesquisa de cartórios no Justiça Aberta (CNJ), lista por UF guardada em `%APPDATA%\Vertice\cartorios\`; rota `/api/sigef/cartorios`. |
| `sigef_documentos.js` | 8 | SIGEF: secção Documentos (dados para requerimentos em `imovel.doc`) e diálogo "Gerar documentos…" (modelos, parcela, data, PDF, lista de campos). |
| `sigef_documentos.py` | 11 | SIGEF: preencher modelos .docx com `{{campos}}` (troca no parágrafo inteiro, sem estragar a formatação), valores do imóvel/parcela/perfil, PDF pelo Word (PowerShell); modelos em `%APPDATA%\Vertice\modelos_documentos\`. |
| `sigef_divisao.js` | 14 | SIGEF: Desmembrar (pela linha ou pela área, paralela a um lado ou a partir de um vértice) e Unir parcelas; vértices novos também nas vizinhas, confrontantes da divisa. Usa `window.SIGEF_PAGINA`. |
| `sigef_matricula.js` | 16 | SIGEF: Restituir matrícula (botão "Matrícula"): colar a descrição, tabela dos lados, fecho e áreas (plana e SGL), desenho por cima, CSV/DXF e criar a parcela com os confrontantes; encaixe por pares, lote só com lados e área, sistema (SAD69, Córrego Alegre) e correção das direções. |
| `matricula_geo.js` | 13 | Geometria da restituição (testável com node): números, ângulos, rumos, áreas, ler tabelas e memoriais, azimutes (azimute, rumo, ângulo horário ou interno), percurso, fecho, Bowditch e lado suspeito; encaixe (Helmert), lote de 4 lados com a área, arcos; texto do OCR (limpar, votar, escolher pelo fecho) e lotes descritos por medidas. |
| `matricula_ocr.py` | 9 | Restituir matrícula, fase 3: PDF digitalizado ou imagem → páginas PNG (pypdfium2 ou, sem ele, o Windows.Data.Pdf) → OCR do Windows (PowerShell, Windows.Media.Ocr) → texto por linhas; releituras noutras resoluções e recortes do original. Rota `/api/sigef/matricula/ocr` (em `sigef.py`). |
| `igrf.js` | 6 | Modelo geomagnético IGRF-14 (testável com node): lê `igrf14coeffs.txt` (coeficientes oficiais da IAGA, 1900–2030) e dá a declinação, inclinação e intensidade num ponto e data; datas em ano decimal. Usado na correção dos rumos magnéticos das matrículas. |
| `notas_geo.js` | 8 | Notas devolutivas (testável com node): partir a nota nas exigências (cabeçalho, marcas numeradas em sequência, fecho), tipo de cada exigência pelas palavras e rascunhos de resposta (pt-BR). |
| `sigef_notas.js` | 25 | SIGEF: painel "Nota devolutiva": ler a nota (OCR ou texto), lista das exigências com tipo, situação, resposta e anexos, "O que o projeto tem", rascunhos, prazo e o ofício de resposta; notas em `sig.notas`, com desfazer. |
| `sigef_notas.py` | 10 | Notas devolutivas no servidor: guardar o original (`projetos/<id>/sigef_notas/`), abri-lo e gerar o ofício de resposta (HTML → PDF e Word). Rotas `/api/sigef/nota/arquivo`, `/oficio`, `/abrir` (pelas `ROTAS`, em `sigef.py`). |
| `igrf14coeffs.txt` | — | Coeficientes do IGRF-14 (IAGA/NOAA), tal como publicados. |
| `sigef_municipios.js` | 4 | SIGEF: camada Municípios (caixa na barra do mapa, desenho por cima do satélite, pede ao servidor só quando a vista sai da zona). |
| `sigef_municipios.py` | 5 | SIGEF: divisas municipais das malhas do IBGE (por UF, guardadas em `%APPDATA%\Vertice\ibge\`), no sistema do projeto; rota `/api/sigef/municipios`. |
| `servidao_geo.js` | 6 | Geometria do caminho de servidão (testável com node): faixa com cantos em esquadria e pontas cortadas na divisa; vértices no sentido horário a começar numa boca. |
| `sigef_servidao.js` | 12 | SIGEF: ferramenta Servidão (eixo no mapa), desenho da faixa e dos pontos E, secção Servidões (tabela, larguras, refazer eixo, juntar aos pontos, apagar). |
| `sigef_servidao.py` | 5 | SIGEF: servidões como parcelas (altitude interpolada nos pontos, geodésicas, azimutes, área SGL) para a tabela, o memorial e a planta; rotas `/api/sigef/servidao/...`. |
| `sigef_gabinete.py` | 8 | SIGEF → Gabinete: o desenho do imóvel (camadas `SIGEF_`) no formato da importação de DXF do CAD; rota `/api/sigef/para-gabinete`. |
| `sigef_receber.js` | 2 | SIGEF: com `?receber=1`, as parcelas vindas do Gabinete (localStorage) entram no imóvel (`receberParcelas` do `sigef.js`). |
| `sigef_sigri.py` | 4 | SIGEF → Mapa do Registro de Imóveis (ONR, antigo SIG-RI): por parcela, shapefile em SIRGAS 2000 geográficas (EPSG 4674), com a altitude (Z), e o .zip com os 4 arquivos (`/api/sigef/sigri`). |
| `sigef_sigmas.js` | 14 | SIGEF: importar os sigmas (ou, em modo "pontos", pontos novos com H e sigmas) de um CSV/TXT (adivinha as colunas e a unidade; liga pelo nome ou pela posição) para `sigmas_pontos` e para os vértices. A parte pura (`lerTabela`, `adivinhar`, `casar`) corre no node. |
| `sigef_geo.js` | 11 | Geometria e tabelas da norma e da planilha oficial (testável com node): SGL, área, azimutes, inverso de Vincenty, tipos de vértice, métodos, limites, validação da precisão (método + tipo + limite), formato GMS. |
| `parcela_divisao_geo.js` | 9 | Geometria de dividir e unir parcelas, SIGEF e Gabinete (testável com node): ponto no contorno, separar um anel por uma divisa, divisa paralela a um lado ou a partir de um vértice para uma área, união de dois anéis vizinhos. |
| `sigef_saidas.py` | 17 | Saídas do SIGEF (`/api/sigef/exportar`, `/api/sigef/abrir`): planilha .ods preenchida no modelo oficial (`sigef_modelo\`) e memorial descritivo HTML/PDF por parcela. |
| `sigef_planta.py` | 40 | Planta do imóvel em DXF à escala (ezdxf), arrumada como a planta do escritório: folha e escala automáticas, tabelas do memorial e das servidões dentro do desenho, quadrícula, rosa dos ventos, mudança de confrontação, servidões; coluna com planta de situação (Esri), confrontantes, carimbo, RT, proprietário, legenda e logotipo. |
| `sigef_planta_layout.py` | 6 | Atualizar um layout da planta do SIGEF sem perder as edições: junta em três vias (base guardada, layout atual, planta nova) com o movimento de cada grupo. |
| `sigef_planta_pdf.py` | 9 | A planta em PDF: desenha em SVG (mm de papel) a folha do DXF montado pelo `sigef_planta.py` (polígonos cheios, imagens, negrito) e imprime-a pelo Edge/Chrome no tamanho da folha. |
| `sigef_modelo\sigef_planilha_modelo_1.4_rc5.ods` | 77 | Modelo oficial da planilha do SIGEF (INCRA), usado como base da exportação. |
| `modulos.py` / `modulos.js` | 2 / 5 | Módulos à escolha (SIGEF, Layout, Fotogrametria, Voos): `%APPDATA%\Vertice\modulos.json`, janela da 1.ª vez no Início e no ⚙ → Módulos…; esconde separadores (`data-modulo`) e botões com `html.sem-<módulo>`. `window.MODULOS` |
| `perfil.py` / `perfil.js` | 10 / 9 | Configurações dos relatórios (botão ⚙ na barra, carregado pelo `barra.js`): perfis (responsável técnico, empresa, logotipo, código de credenciado), um ativo; `%APPDATA%\Vertice\perfil.json`. |
| `sigef.py` | 14 | Servidor (`/api/sigef/...`): credenciado e contadores (`%APPDATA%\Vertice\sigef_credenciado.json`), reservar códigos, `sigef.json` do projeto, geodésicas SIRGAS 2000, importar parcelas certificadas e "Baixar do INCRA" (WFS do GeoPortal à volta do levantamento). |
| `sigef_incra.py` | 33 | `/api/sigef/incra/...`: pesquisa no WFS do GeoPortal do INCRA, baixar uma área, ler o memorial do SIGEF em PDF (códigos e altitudes; leitor mínimo de PDF), os CSV de Vértices/Limites do SIGEF (importados ou puxados pela janela do SIGEF aberta no programa, `evaluate_js`) e juntar os vértices de uma certificada aos pontos do projeto. |

## Superfície: base, superfícies, pontos, grupos, análise, perfis, histórico

| Ficheiro | kB | O que faz |
|---|---|---|
| `topo.html` | 120 | Página: Superfície · Vértice |
| `topo.py` | 20 | Vértice - Módulo Topo ========================================= Le pontos (P,E,N,Z,D), aplica as regras de estilizacao por codigo e exporta um DXF com |
| `topo_api.py` | 40 | Pedidos do servidor para os separadores Superfície e Regras. |
| `topo_superficies.js` | 30 | Gestor de superfícies de um projeto (separador "Superfícies" da barra lateral). |
| `topo_layout.js` | 5 | Gabinete → Layout: "Enviar para layout…" no painel do CAD (zona, layout novo ou existente, escala, pontos) → `/api/layout/vista-nova`. |
| `topo_sigef.js` | 6 | Gabinete ↔ SIGEF: com `?sigef=1` vai ao CAD e abre o painel de importação com o desenho do SIGEF; "Enviar para o SIGEF" (polilinhas fechadas escolhidas no CAD, ou parcelas do separador Parcelas) passa-as ao SIGEF por localStorage. |
| `topo_vista.js` | 8 | Gabinete: zoom janela (ZJ), zoom anterior (ZA) e vistas guardadas (`desenho.vistas`); botão Zoom na secção Vista da fita. `window.VISTA` |
| `topo_referencias.js` | 17 | Gabinete: separador Referências: a lista das imagens, PDF e DXF por baixo do desenho (e o estilo dos cartões da ortofoto e do satélite), ligadas ao ficheiro; colocar por 2 pontos; snap nos DXF (`linhasSnap`, usado no `topo_cad.js`); `desenho.referencias`. `window.REFERENCIAS` |
| `referencias.py` | 10 | Servidor das referências: escolher o ficheiro, PNG das imagens (GDAL, reprojeta) e PDF (pypdfium2, opcional), DXF pelo `dxf_importar`; memória em `projetos/<id>/referencias/` |
| `topo_quad.js` | 5 | Gabinete: menu rápido junto ao cursor sobre um objeto selecionado (como o Quad do BricsCAD); botão QUAD na barra de estado. `window.CAD_QUAD` |
| `topo_orto_cad.js` | 8 | Gabinete: botão e painel "Para o CAD…" da ortofoto (separador Referências); a interface do `orto_cad.py`. |
| `topo_orto_nuvem.js` | 13 | Gabinete: botão e painel "Da nuvem…" da ortofoto (separador Referências): zona, realce e linhas; a interface do `orto_nuvem.py`. |
| `topo_satelite.js` | 6 | Gabinete: imagem de satélite (Esri) por baixo do desenho, posta com `/api/plano/geo`; secção Satélite no separador Ver. |
| `topo_sem_terreno.js` | 3 | Obra sem terreno: aviso no painel Obra e botões que precisam do terreno desligados; `window.temTerrenoObra()`. |
| `topo_pontos.js` | 12 | Separador "Pontos" da Superfície: os pontos do projeto, independentes de qualquer superfície. |
| `topo_pontos_selecao.js` | 13 | Selecionar pontos no desenho: clique, retângulo (clique-clique), laço (arrastar), polígono e dentro de polilinhas fechadas; Inverter, Apagar e Repor (`window.SELPONTOS`). |
| `topo_menu.js` | 11 | Menu do botão direito no desenho (soltar sem arrastar): opções conforme a seleção — pontos (grupos, inverter, apagar) e polilinhas fechadas (pontos dentro, apagar os de fora); `window.MENU_CONTEXTO.registar`. |
| `topo_grupos.js` | 11 | Grupos de pontos no separador Superfície (o gestor é o comum: grupos_gestor.js) |
| `topo_analise.js` | 59 | Volumes entre superfícies e perfis (separador Superfície) |
| `topo_perfis.js` | 20 | Gestor de perfis (separador "Perfis" da barra lateral). Os perfis ficam todos "vivos" na obra: |
| `topo_relatorio.js` | 10 | Relatório da análise (separador Análise → "Relatório (HTML / PDF)") |
| `topo_historico.js` | 7 | Desfazer (Ctrl+Z) e refazer (Ctrl+Y ou Ctrl+Shift+Z) em toda a Superfície, pela ordem das ações: |
| `topo_copias.js` | 5 | Cópias de segurança do projeto (clique no "Guardado às…" da barra de cima da Superfície). |
| `topo_doca.js` | 3 | Doca em baixo do mapa (como a dos perfis) para os gráficos e editores visuais que ficam pequenos no painel |
| `topo_selecao.js` | 5 | Apagar triângulos por polígono (desenhado) ou por uma polilinha fechada do CAD (dentro ou fora), |
| `topo_zona_nuvem.js` | 13 | Superfícies → "Superfície de uma zona da nuvem…": zona desenhada ou polilinha fechada do CAD; gera os keypoints das nuvens do projeto só lá dentro, cria a superfície e abre-a. |
| `landxml_cmp.py` | 23 | LandXML (troca com o Civil 3D) e comparação de pontos com uma superfície ============================================================================= |

## Superfície: CAD, cotas e parcelas

| Ficheiro | kB | O que faz |
|---|---|---|
| `topo_cad.js` | 104 | Desenho CAD sobre os pontos (separador "CAD" da Superfície) |
| `topo_cad_edicao.js` | 40 | Ferramentas de edição do Desenho (fase 2): Esticar, Matriz, Chanfro, Alongar, Alinhar, Dividir, Copiar propriedades, Duplicados, Seleção rápida, Ctrl+C/Ctrl+V, troço em arco e grip de textos/blocos. Registam-se no `topo_cad.js` (`CAD.registarFerramenta`, `CAD.nucleo`). |
| `cad_geo.js` | 13 | Geometria das ferramentas CAD (sem dependências; testável com node) |
| `topo_cotas.js` | 33 | Cotas e medições (separador "Cotas" do Gabinete): também contínuas, de base, raio, diâmetro, chamadas, estilos de cota e cotas associativas |
| `topo_parcelas.js` | 28 | Parcelas (separador "Parcelas" da Superfície), à maneira das parcels do Civil 3D |
| `topo_divisao.js` | 15 | Parcelas: Desmembrar (pela linha ou pela área) e Unir no Gabinete; divisória no CAD (camada PARCELAS) ou polilinhas partidas/juntas; sementes a mais nas vivas. Usa `window.PARCELAS` e `parcela_divisao_geo.js`. |
| `dxf_importar.py` | 6 | Lê um DXF para o desenho CAD da Superfície (separador CAD → Importar DXF). |
| `geometria_dxf.py` | 15 | DXF genérico em coordenadas reais (ligações, superfície da obra) ================================================================================== Re |

## Obra: estradas, secção tipo, rotundas, ligações, ajustes

| Ficheiro | kB | O que faz |
|---|---|---|
| `topo_fita.js` | 13 | Ferramentas do mapa numa fita em cima do desenho (tipo CAD), com ícones e secções; grupo Parcelas; botão para voltar à coluna (`localStorage`). Usa os mesmos botões de `#ferramentas`. |
| `topo_separadores.js` | 9 | Separadores em cima da fita (Pontos, Terreno, Desenho, Cotas, Parcelas, Análise, Obra) ligados a `window.NAVEGACAO`; sub-barras de Pontos e Obra; painéis e ações em Terreno e Análise. |
| `topo_objetos.js` | 12 | Coluna Objetos à esquerda (árvore tipo Prospector): pontos, superfícies, camadas do CAD, parcelas, cotas, perfis e obra; olho, abrir o painel, aproximar. `window.OBJETOS`. |
| `topo_seta.js` | 14 | Seta (Selecionar) comum a todos os separadores do Gabinete: filtro, clique, retângulo, laço, Delete e Esc. Carrega-se no fim; os módulos dão-lhe o que está numa área (`naArea`, `objetosNaArea`). |
| `topo_comecar.js` | 5 | Gabinete vazio: no meio do mapa, os quatro botões para começar. `window.COMECAR`. |
| `topo_propriedades.js` | 14 | Coluna da direita: Propriedades da seleção (CAD, vários, parcela) em cima e lista de Camadas em baixo, com o painel do separador no meio. Usa `CAD.mudarPropriedades`. |
| `topo_comandos.js` | 15 | Linha de comando por baixo do desenho: comandos escritos (L, M, CO, DI, PARCELA…) e pontos escritos (E,N · @dE,dN · @dist<azimute) para o CAD e as Cotas (`CAD.comPonto`). |
| `topo_navegacao.js` | 13 | Superfície em 5 grupos (Dados, Terreno, Desenho, Análise, Obra) com separadores e ferramentas pelo contexto; camada por cima dos 11 painéis de sempre (escondidos, mesmos `data-aba`); acompanha quando outro código abre um painel. |
| `topo_obra.js` | 8 | Gestor da obra (separador "Obra" da barra lateral): estradas, rotundas e ligações como objetos. |
| `estrada_geo.js` | 17 | Geometria de estradas: diretriz (retas, clotoides, arcos) e rasante (parábolas) |
| `topo_estradas.js` | 31 | Estradas no separador Superfície (fase 1: diretriz, rasante e perfil longitudinal) |
| `diretriz_edicao.js` | 18 | Obra → Estrada → "Editar no mapa": edição da diretriz em planta, à mão. |
| `troco_livre.js` | 16 | Obra → Estrada → "⛓ Troço livre…": encaixar a estrada numa rua existente. |
| `troco_livre_geo.js` | 10 | Troço livre: uma rua existente (polilinha do CAD) passa a fazer parte da diretriz. |
| `estrada_dxf.py` | 3 | Ler o eixo de uma estrada de um DXF ==================================================== Aceita polilinhas (LWPOLYLINE e POLYLINE 2D). Cada vértice en |
| `seccao_geo.js` | 16 | Secção tipo de estradas: blocos paramétricos, taludes até ao terreno e áreas |
| `topo_seccao.js` | 61 | Secção tipo das estradas (fase 2): editor da secção, editor de blocos, |
| `topo_norma.js` | 7 | Verificação da norma de traçado (painel da estrada): planta (raios, clotoides) e perfil (inclinações, |
| `rotunda_geo.js` | 10 | Geometria de rotundas (planta, altimetria e superfície). Sem dependências (testável com node). |
| `topo_rotundas.js` | 34 | Rotundas no separador Superfície: anel, ramos ligados às estradas, altimetria em plano, |
| `rotunda_dxf.py` | 5 | Rotunda em DXF (coordenadas reais) =================================================== A geometria é calculada no editor (rotunda_geo.js) e chega pron |
| `ligacao_geo.js` | 3 | Peças geométricas das ligações (sem dependências; testável com node) |
| `topo_ligacoes.js` | 34 | Ligações entre estradas (em T e cruzamentos), cortes das estradas nas rotundas e ligações, |
| `topo_ajustes.js` | 51 | Obra → Ajustes: edições de pormenor por cima da obra paramétrica. |
| `topo_implantacao.js` | 21 | Pontos de implantação (para o GNSS / estação total no campo), de três fontes: |
| `perfis_dxf.py` | 28 | Perfil longitudinal, transversais e planta do eixo em DXF ========================================================================= As cotas ao longo  |

## Obra: drenagem

| Ficheiro | kB | O que faz |
|---|---|---|
| `drenagem_geo.js` | 8 | Cálculo dos sistemas de drenagem (coletores com caixas, sarjetas). Sem dependências: usado pelo |
| `topo_drenagem.js` | 49 | Obra → Drenagem: coletores com caixas (troços com inclinações, entregas noutras caixas), sarjetas |

## Testes (pasta `testes/`, na raiz)

| Ficheiro | O que faz |
|---|---|
| `testes/correr.py` / `correr.bat` | Corre todos os testes (`--rapido`: sem o browser). Ver `testes/LEIAME.md`. |
| `testes/ambiente.py` | Cópia temporária e isolada do programa (projetos, `%APPDATA%`), projetos de ensaio inventados e servidor numa porta livre. |
| `testes/geo.test.js` | Testes da geometria pura (`node --test`). |
| `testes/test_sigef.py` | Saídas do SIGEF (ODS, memorial, planta DXF) e gravar/ler a obra. |
| `testes/test_voos.py` | Planeador de Voos: motor do plano sem projeto, caminhos longos, dados v2, sistema, calcular, exportar e renomear, voos em área, formas de ficheiro/CAD, importar os planos da Fotogrametria, as zonas UAS por país (ED-269/ED-318, FRZ do Brasil, altura do voo) e os municípios do IBGE. |
| `testes/test_gnss.py` | Separador GNSS: coordenadas e tempo, leitor de RINEX, estações, descargas (sem rede), preparar e servidor. |
| `testes/test_gnss_satelites.py` | GNSS: mapa satélites × tempo (sinal, presença, saltos), cortes nas opções, no RINEX filtrado e no vetor, rota e cache. |
| `testes/test_geoide.py` | Geoide: interpolação, zonas (Santana/Imbituba), σ, saídas do GNSS com altitude; Portugal contra a tabela da ReNEP. |
| `testes/test_gnss_rede.py` | GNSS: rede de bases (pares, coerência, pesos, mesmo marco em dias diferentes, recusas, rota de ajustar/aceitar/anular, relatório). |
| `testes/test_gnss_sugestoes.py` | GNSS: cortes sugeridos (períodos, só num vetor, satélites que têm de sobrar), regra do «melhor» e rota do ensaio. |
| `testes/test_gnss_vizinhas.py` | GNSS: correção do PPP pelas vizinhas (pesos, estações de fora, altura intacta), cobertura e renovação das efemérides transmitidas. |
| `testes/test_gnss_partes.py` | GNSS: controlo por partes (divisão, opções do resultado, partes sem solução, rota, relatório) e a bancada (janelas, resumo). |
| `testes/test_gnss_rtk.py` | GNSS fase 4: ler os CSV dos RTK, translação, rotas (importar, alterar, apagar, relatório) e saídas (CSV/TXT, pontos do projeto, SIGEF). |
| `testes/test_gnss_rover.py` | GNSS fase 3: sugerir a base, importar em lote, processar rovers (RTKLIB falso), mudar a coordenada da base, fase incoerente → DGPS, erros, relatório, sinal médio, verificação com ruído e o vetor zero real. |
| `testes/test_gnss_opcoes.py` | GNSS: opções de processamento (validar, Automático, janela, alturas), verificação (séries inventadas e a IGP0 real) e convergência do PPP. |
| `testes/test_gnss_base.py` | GNSS fase 2a: VEMOS e épocas, RTKLIB (juntar RINEX, `.conf`, `.pos`, vetor real), ajuste MMQ, processar e relatório. |
| `testes/dados_gnss/` | Uma hora da ARRD e da IGP0 (ReNEP, 30 s, GPS+Galileo), navegação, ANTEX reduzido e SP3/CLK rápidos do IGS, para o vetor e o PPP reais. |
| `testes/test_ia.py` | Ligação às IAs: chave e módulo, leituras, ponte para a página (simulada) e o protocolo MCP do `vertice_mcp.py`. |
| `testes/test_interface.py` | No browser (Playwright + Edge): páginas sem erros e fluxos de ponta a ponta. |

## Outras pastas

- `app/gnss_bin/` e `app/gnss_dados/`: executáveis (RTKLIB-EX, crx2rnx) e lista da RBMC e VEMOS2022 do separador GNSS (fora do git; `gnss_preparar.py --tudo`).
- `app/voos_dados/`: dados de base do separador Voos (fora do git; geram-se com `voos_preparar.py`; vão no instalador).

- `app/libs/`: bibliotecas JavaScript de terceiros (não mexer).
- `app/blocos_seccao_padrao.json`: blocos padrão da secção tipo.
- Fora de `app/` (não vão para o git): `dados/` (nuvens COPC), `projetos/`, `saidas/`, `potree/`, `extras/`.
