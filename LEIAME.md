# Vértice

*o ponto onde tudo começa*

Programa de topografia e projeto: nuvens de pontos (drone, LiDAR SLAM), pontos de campo (GNSS, estação total),
superfícies, volumes e perfis, desenho CAD, cotas, parcelas, estradas, rotundas, ligações, drenagem, relatórios,
implantação e imóveis rurais para o SIGEF (INCRA). Exporta DXF, CSV, KML, LandXML e HTML/PDF.

Criado por Iago, engenheiro geoespacial, em Viana do Castelo, para ajudar os colegas topógrafos que não têm bons
programas para trabalhar em paz. Desenvolvido em conjunto com o Claude, da Anthropic.

Tudo o que o programa faz: [docs/FUNCIONALIDADES.md](docs/FUNCIONALIDADES.md).

## Licença

Copyright (C) 2026 Iago

O Vértice é **software livre**: pode usá-lo, estudá-lo, alterá-lo e distribuí-lo nos termos da
**GNU Affero General Public License, versão 3** (AGPL-3.0), publicada pela Free Software Foundation.
O texto completo está no ficheiro [LICENSE](LICENSE).

Em resumo (o que vale é o texto da licença):

- pode usá-lo à vontade, também em trabalho pago;
- quem distribuir o Vértice, alterado ou não, tem de entregar também o código-fonte, com a mesma licença,
  e manter este aviso de autoria;
- quem puser uma versão alterada a funcionar num servidor, para outras pessoas a usarem pela rede, tem de lhes
  oferecer o código-fonte dessa versão;
- não há garantia nenhuma: o programa é dado como está.

## Software de terceiros

O Vértice assenta em software livre de outros autores. Cada um mantém a sua própria licença:

| Componente | Para quê | Licença |
|---|---|---|
| Potree 1.8 (pasta `potree/`, com three.js, Cesium, OpenLayers, d3 e outras em `potree/libs/`) | visualizador 3D | BSD-2-Clause (cada biblioteca traz o seu ficheiro de licença) |
| Delaunator (`app/libs/`) | triangulação | ISC |
| PDAL | nuvens de pontos | BSD |
| GDAL / OGR | coordenadas e formatos geográficos | MIT |
| PROJ (com o GDAL e o PDAL) | sistemas de coordenadas | MIT |
| NumPy, SciPy | cálculo | BSD |
| ezdxf | DXF | MIT |
| pywebview | janela do programa | BSD-3-Clause |
| RTKLIB-EX (`rnx2rtkp`, `convbin`; T. Takasu, rtklibexplorer) | cálculo GNSS | BSD-2-Clause |
| RNXCMP (`crx2rnx`; Y. Hatanaka, GSI) | RINEX comprimido | a da GSI, com citação do autor |
| Python (Miniforge) | linguagem | PSF |

O Agisoft Metashape, se estiver instalado, é usado por fora e tem licença própria (comercial); não faz parte do Vértice.

Dados do separador GNSS que vão no instalador: geoide GeodPT08 (© DGT + FCUL, CC BY 4.0), modelos de ondulação geoidal
hgeoHNOR2020 e hgeoHNOR2025 e coordenadas da RBMC (IBGE), velocidades VEMOS2009 e VEMOS2022 (SIRGAS).

Os dados de base dos Voos (`app/voos_dados/`, gerados por `voos_preparar.py`) vêm de fontes externas e seguem as
licenças dessas fontes; não estão no repositório.
