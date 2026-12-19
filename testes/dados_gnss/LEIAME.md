# Dados de ensaio do GNSS (testes/test_gnss_base.py)

Uma hora (12-11-2026, 09:00–09:59 GPS) de duas estações da **ReNEP** (Direção-Geral do Território), descarregadas do
FTP público da DGT e reduzidas pelo `gnss_rtklib.juntar_rinex` a 30 s e só GPS + Galileo:

- `arrd316j_30s.rnx.gz`, `igp0316j_30s.rnx.gz` — observações (RINEX 3.04);
- `igp0316j.26n.gz`, `igp0316j.26l.gz` — navegação GPS e Galileo da IGP0;
- `antenas.atx.gz` — o ANTEX `igs20.atx` do IGS só com as antenas das duas estações (LEIAS10, TWIVP6050_CONE) e os
  satélites GPS válidos em 2026 (para o PPP);
- `igs0rap316_orb.sp3.gz`, `igs0rap316_clk_0811.clk.gz` — órbitas e relógios **rápidos** do IGS (BKG) desse dia; o
  CLK só com os satélites, das 08 às 11 h.

O `test_vetor_real` calcula a ARRD contra a IGP0 (≈ 26 km) e compara com as coordenadas da tabela da DGT
(`app/gnss_renep.json`): em planta fica a ~1 cm (a 5 s e com GLONASS, ~1 mm); em altura a tabela difere uns 5 cm, por isso só se testa a planta.

O `test_ppp_real` faz o PPP (GPS, flutuante) da IGP0 nessa hora: fica a decímetros do PPP de 11 h (o de 24 h dá
−5,7 / 0,4 / −4,8 cm em E/N/h da tabela da DGT depois de passado a ETRF2000).
