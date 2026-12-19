"""gnss_referenciais.py — Separador GNSS (fase 2b): passar o resultado do PPP (IGS20 ≈ ITRF2020, na época da
observação) para o referencial de trabalho.

- Brasil: ITRF2020(t) → 2000,4 com a velocidade do VEMOS2022 (que está em ITRF2020) → ITRF2000 em 2000,4, que é o
  SIRGAS2000 (o mesmo princípio do IBGE-PPP).
- Portugal continental: ITRF2020(t) → ETRF2000(t) (EPSG:10586, nota técnica 1 da EUREF), o ETRS89 da ReNEP.
- Madeira e Açores (ITRF93/PTRA08) e o resto do mundo: não há conversão (erro claro).

Helmert de 14 parâmetros, convenção vetor-posição: X' = X + T + D·X + R×X, com os parâmetros levados à época t
(P(t) = P + Ṗ·(t − época)). Unidades: mm, mas, ppb (e por ano). Valores do EPSG/IERS, conferidos com o PROJ.
"""
import math

import gnss_vemos
import idioma

EPOCA_SIRGAS = 2000.4

ITRF2020_ITRF2000 = {"nome": "ITRF2020 → ITRF2000 (IERS)", "epsg": None, "epoca": 2015.0,
                     "T": (-0.2, 0.8, -34.2), "dT": (0.1, 0.0, -1.7), "R": (0.0, 0.0, 0.0), "dR": (0.0, 0.0, 0.0),
                     "D": 2.25, "dD": 0.11}
ITRF2020_ETRF2000 = {"nome": "ITRF2020 → ETRF2000 (EUREF, EPSG:10586)", "epsg": 10586, "epoca": 2015.0,
                     "T": (53.8, 51.8, -82.2), "dT": (0.1, 0.0, -1.7), "R": (2.106, 12.74, -20.592),
                     "dR": (0.081, 0.49, -0.792), "D": 2.25, "dD": 0.11}

_MAS = math.pi / 180 / 3600 / 1000


def helmert(xyz, par, t):
    """Aplica a transformação `par` na época decimal t. Devolve [X, Y, Z] (m)."""
    dt = t - par["epoca"]
    tx, ty, tz = ((a + b * dt) / 1000 for a, b in zip(par["T"], par["dT"]))
    rx, ry, rz = ((a + b * dt) * _MAS for a, b in zip(par["R"], par["dR"]))
    d = (par["D"] + par["dD"] * dt) * 1e-9
    x, y, z = (float(v) for v in xyz)
    return [x + tx + d * x - rz * y + ry * z,
            y + ty + d * y + rz * x - rx * z,
            z + tz + d * z - ry * x + rx * y]


def para_etrf2000(xyz_itrf2020, t):
    return helmert(xyz_itrf2020, ITRF2020_ETRF2000, t)


def para_sirgas2000(xyz_itrf2020, t, grelha=None, modelo=None):
    """ITRF2020 na época t → SIRGAS2000 2000,4. Devolve {xyz, velocidade (vn, ve m/a), xyz_2000_4_itrf2020}."""
    import gnss_coord
    lat, lon, _ = gnss_coord.ecef_para_geod(*xyz_itrf2020)
    vn, ve = gnss_vemos.velocidade(lat, lon, grelha, modelo)
    x00 = gnss_vemos.levar(xyz_itrf2020, gnss_vemos.velocidade_ecef(lat, lon, vn, ve), t, EPOCA_SIRGAS)
    return {"xyz": helmert(x00, ITRF2020_ITRF2000, EPOCA_SIRGAS), "velocidade": (vn, ve),
            "xyz_2000_4_itrf2020": [float(v) for v in x00]}


def regiao(lat, lon):
    """"Brasil" ou "Portugal" (continental), pela posição; ValueError para as ilhas e o resto do mundo."""
    if 36.8 <= lat <= 42.2 and -9.6 <= lon <= -6.1:
        return "Portugal"
    if (32.3 <= lat <= 33.2 and -17.4 <= lon <= -16.2) or (36.8 <= lat <= 39.9 and -31.4 <= lon <= -24.9) \
            or (29.9 <= lat <= 30.2 and -16.1 <= lon <= -15.8):
        raise ValueError(idioma.t("Madeira e Açores estão em ITRF93/PTRA08: não há fórmula oficial simples para lá levar o PPP. "
                                  "Use a triangulação com as estações da ReNEP das ilhas."))
    if -34.0 <= lat <= 6.0 and -75.0 <= lon <= -28.0:
        return "Brasil"
    raise ValueError(idioma.t("O PPP só converte para SIRGAS2000 (Brasil) e ETRS89 (Portugal continental): esta sessão está "
                              "fora ({lat}, {lon}).", lat=f"{lat:.2f}", lon=f"{lon:.2f}"))
