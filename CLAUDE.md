# Vértice — guia para o Claude Code

Programa próprio do Iago (engenheiro geoespacial, Viana do Castelo) para topografia e projeto: nuvens de pontos (drone,
LiDAR SLAM), pontos de campo (GNSS, estação total), superfícies, volumes e perfis, desenho CAD, cotas, parcelas, estradas,
rotundas, ligações, drenagem, ajustes de pormenor, relatórios e implantação. Exporta DXF, CSV, KML, LandXML e HTML/PDF;
o acabamento final faz-se no ZWCAD. Versão 0.8.4.6. Detalhe de tudo: `docs/FUNCIONALIDADES.md`.

## Regras de trabalho
- **Tudo em português de Portugal**: respostas, comentários no código, textos da interface e mensagens (o separador
  SIGEF, para o Brasil, tem os textos da página em português do Brasil).
  Nome à vista: "Vértice"; nomes de pastas e ficheiros sem acentos ("vertice").
- **Poupar contexto**: para encontrar código, primeiro `docs/MAPA_FICHEIROS.md` e `grep`; abrir só as partes precisas
  dos ficheiros grandes (`topo.html`, `topo_cad.js`, `topo_seccao.js`, `servidor.py`...).
- **Uma tarefa de cada vez.** Propor a abordagem antes de mudanças grandes. No fim: verificar, atualizar a documentação
  (`docs/FUNCIONALIDADES.md` e, se houver ficheiros novos, `docs/MAPA_FICHEIROS.md`) e fazer **commit** com mensagem clara em português.
- **Nunca mexer nos dados reais** (`projetos/`, `dados/`, `saidas/`) sem pedir; para testar, usar uma cópia de um projeto.
- Nos ficheiros partilhados por quase tudo (`servidor.py`, `projeto_dados.py`, `topo_api.py`, `topo.html`, `biblioteca.py`,
  `grupos.py`, `geometria_dxf.py`, `janela.py`, `vertice.iss`), mudanças mínimas e nomes de funções novos únicos.
- Não mudar comportamentos existentes sem dizer; as estradas/obras que já existem não devem mudar com uma funcionalidade nova.

## Como está montado
- `app/janela.py` (pywebview) arranca `app/servidor.py` (ThreadingHTTPServer, porta 8000 ou a seguinte livre) e abre as
  páginas HTML. Sem bundler: cada página carrega scripts clássicos; cada módulo é uma IIFE que expõe `window.NOME`
  (`CAD`, `COTAS`, `PARCELAS`, `ESTRADAS`, `ROTUNDAS`, `LIGACOES`, `SECCAO`, `DRENAGEM`, `AJUSTES`, `DOCA`, `ANALISE`, `SUPS`...).
- Python: PDAL, numpy, scipy, ezdxf, gdal (ambiente Miniforge **`nuvem`**). Visualizador 3D: Potree 1.8 (`potree/`).
- Página principal de trabalho: `app/topo.html` (Gabinete, antes "Superfície"; 5 grupos em `topo_navegacao.js`) com os módulos `topo_*.js`. Geometria pura e testável com
  node: `*_geo.js` (`estrada_geo`, `seccao_geo`, `rotunda_geo`, `ligacao_geo`, `drenagem_geo`, `cad_geo`, `troco_livre_geo`).
- Separador **SIGEF** (`sigef.html`, `sigef.js`, `sigef_geo.js`, `sigef.py`): imóveis rurais para o INCRA; `sigef.json` no
  projeto; credenciado e contadores dos códigos em `%APPDATA%\Vertice\` (os números nunca se repetem).
- Separador **Voos** (`voos.html`, `voos.js`, `voos.py`): planos de voo por blocos, independente dos projetos; cada
  projeto de voos é uma pasta à escolha (NAS) com `vertice_voos.json`. Dados de base em `app/voos_dados/`
  (fora do git; `python voos_preparar.py`).
- Separador **GNSS** (`gnss.html`, `gnss.js`, `gnss_mapa.js`, `gnss.py`, `gnss_*.py`): pós-processamento GNSS estático
  (fase 1: RINEX, estações RBMC/ReNEP, descargas; fase 2a: base por triangulação com o RTKLIB, épocas VEMOS,
  ajuste MMQ e relatório; fase 2b: PPP com os produtos do IGS → SIRGAS2000/ETRS89); dados em `projetos/<id>/gnss/`. Ferramentas em `app/gnss_bin/` e lista
  da RBMC em `app/gnss_dados/` (fora do git; `python gnss_preparar.py --tudo`).
- Separador **Redes** (`redes.html`, `redes.js`, `redes.py`, `redes_*.py`): ajustamento de poligonais e redes de estação
  total por MMQ (2D + cotas; caderneta à mão, CSV, `.fbk` do Civil 3D; fixos/ponderados, congelar; monografias em PDF); dados em
  `projetos/<id>/redes/`.
- Dados de um projeto: `projetos/<id>/` → `projeto.json`, `pontos.json`, `grupos.json`, `superficies/`, `obra.json`
  (estradas, rotundas, ligações, perfis, desenho CAD, drenagem, ajustes), `_copias/` (cópias de segurança automáticas).

## Convenções do código (seguir ao acrescentar coisas)
- **Coordenadas**: no editor são locais (`x = E − S.ox`, `y = N − S.oy`); ao gravar convertem-se em absolutas (PT-TM06).
- **Gravar/carregar** a obra: cada módulo embrulha `window.dadosSuperficie` e `window.carregarSuperficie`. Uma chave nova da
  obra tem de entrar em `OBRA_CHAVES` (`projeto_dados.py`), senão não fica gravada.
- **Desfazer**: acrescentar a parte em `PARTES` de `topo_historico.js` (`estado()` / `repor()` do módulo).
- **Desenho no mapa**: encadear `window.desenharRotundas` no `DOMContentLoaded` (o `topo_rotundas.js` define-a de raiz);
  pré-visualizações por cima em `window.desenharAnaliseSobre`.
- **Ferramentas**: `ferramenta("nome")`, `S.ferr`; cliques/teclas por `window.cliqueAnalise` / `window.teclaAnalise` (ou
  ouvintes em captura no `cv`); dicas em `window.MENSAGENS_ANALISE`.
- **Memórias (caches)** que dependem da obra incluem `window.AJUSTES?.versao?.()` na chave.
- Gráficos grandes (perfis da drenagem, dos ajustes, zona dos grupos) abrem-se na **doca** (`window.DOCA`, `topo_doca.js`).
- DXF: estilo de texto `VERTICE`; camadas com o nome do código; as da Biblioteca → cor e tipo de linha de lá.
- **Idiomas** (pt-PT origem; pt-BR, en, es): todo o texto novo que o utilizador vê passa por `t("frase inteira", {marcador})`
  (`window.t` / `IDIOMA.t` no JS, `idioma.t(...)` no Python) — nunca juntar pedaços traduzidos; plurais em frases à parte;
  contexto opcional depois de `|`. Números, PK/estacas e datas no ecrã por `IDIOMA.num`/`pk`/`data`/`dataHora`; os ficheiros
  de troca (CSV, TXT, LandXML, KML, JSON) sempre com ponto decimal. Depois: `python app\idioma_extrair.py --escrever <separador>`
  e traduzir em `app/idiomas/*.json` seguindo `docs/glossario.md` (o `test_idioma` falha se um separador já feito ficar por traduzir).

## Correr e testar
- Abrir o programa: `app\iniciar.bat` (ativa o `nuvem` e corre `janela.py`).
- Só o servidor (para testes): no `app/`, `python -c "import servidor; s,p=servidor.criar_servidor(8134); s.serve_forever()"`
  e abrir `http://localhost:8134/app/topo.html?projeto=<id>` (`&sup=<id>` para uma superfície).
- **Testes automáticos:** `python testes\correr.py` (no `nuvem`; `--rapido` sem o browser) — correr antes de cada commit e
  acrescentar testes em `testes/` para o que se faz de novo ou se corrige (ver `testes/LEIAME.md`).
- Verificação mínima de cada mudança: `node --check <ficheiro.js>`, `python -m py_compile <ficheiro.py>`; os `*_geo.js`
  testam-se com `node -e 'const G=require("./app/estrada_geo.js"); ...'`.
- Mudanças de interface: testar no browser com Playwright (`pip install playwright` + `python -m playwright install chromium`
  no ambiente `nuvem`), num projeto de ensaio; conferir os DXF com `ezdxf`.
- Portátil e instalador: `app\montar_portatil.bat` e depois `app\vertice.iss` no Inno Setup 6.

## Pendentes
- Testar uma obra real do princípio ao fim (o instalador 0.8.3 já foi gerado).
- Registo de nuvens: testar com SLAM real (manual/pontos, posição automática, ICP e ajuste em bloco estão no separador Registo), e a correção da trajetória pelos pontos da estação (Registo › Trajetória) com as leituras do edifício E. Deriva dentro de um varrimento (partir em troços) só se fizer falta.
- Zonas nos ajustes (plano, pendente, cota fixa num polígono, com transição) — quando fizer falta.
- Manual do utilizador; integração com o CADCraft.
