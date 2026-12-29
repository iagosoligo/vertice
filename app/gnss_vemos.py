"""gnss_vemos.py — Velocidades do modelo VEMOS2022 (SIRGAS) e épocas, para levar as coordenadas da RBMC (SIRGAS2000,
época 2000,4) à época da observação e devolver o ponto calculado a 2000,4.

O ficheiro (VEMOS2022.TXT, do SIRGAS) descarrega-se com `python gnss_preparar.py --vemos` para app\\gnss_dados\\.
Linhas `lat lon vN vE σN σE` (graus; m/ano), grelha de 1° só onde há dados, referencial ITRF2020.
Também o VEMOS2009 (linhas `lat lon vN vE`, ITRF2005), o modelo anterior do SIRGAS, como alternativa nas opções
da sessão (ensaio numa base: o PPP ficou mais perto do IBGE-PPP, de 6,3 cm para 2,8 cm). Descarrega-se na
primeira vez que faz falta. Num vetor só conta a
diferença entre as velocidades do ponto e da estação, por isso o referencial das velocidades não pesa.
"""
import math
from datetime import datetime
from pathlib import Path

from gnss_estacoes import PASTA_DADOS
import idioma

ARQ_VEMOS = PASTA_DADOS / "VEMOS2022.TXT"
URL_VEMOS = "https://www.sirgas.org/fileadmin/docs/VEMOS2022.TXT"
NOME = "VEMOS2022"
ARQ_VEMOS2009 = PASTA_DADOS / "VEMOS2009.TXT"
URL_VEMOS2009 = "https://www.sirgas.org/fileadmin/docs/VEMOS2009.TXT"
CITACAO_2009 = ("Drewes H., Heidbach O. (2012) The 2009 Horizontal Velocity Field for South America and the Caribbean. "
                "IAG Symposia 136: 657–664, doi:10.1007/978-3-642-20338-1_81")
MODELOS = ("VEMOS2022", "VEMOS2009")
CITACAO = ("Sánchez L., Drewes H., Kehm A., Seitz M. (2022) SIRGAS reference frame analysis at DGFI-TUM. "
           "Journal of Geodetic Science 12(1), 92–119, doi:10.1515/jogs-2022-0138")
RAIO_GRAUS = 1.5

_memoria = {}


def citacao(modelo=None):
    return CITACAO_2009 if modelo == "VEMOS2009" else CITACAO


def arquivo(modelo=None, abrir_url=None):
    """O ficheiro do modelo; o VEMOS2009 descarrega-se do SIRGAS se ainda não estiver na pasta."""
    if modelo != "VEMOS2009":
        return ARQ_VEMOS
    if not ARQ_VEMOS2009.is_file():
        import urllib.request
        try:
            with (abrir_url or urllib.request.urlopen)(URL_VEMOS2009, timeout=60) as r:
                dados = r.read()
        except OSError:
            raise ValueError(idioma.t("Não consegui descarregar o VEMOS2009 do SIRGAS (sem internet?).")) from None
        ARQ_VEMOS2009.parent.mkdir(parents=True, exist_ok=True)
        parcial = ARQ_VEMOS2009.with_name(ARQ_VEMOS2009.name + ".parcial")
        parcial.write_bytes(dados)
        parcial.replace(ARQ_VEMOS2009)
    return ARQ_VEMOS2009


def ler_vemos(caminho=None):
    """A grelha: {(lat, lon) inteiros: (vn, ve)} em m/ano. Lê-se uma vez por caminho."""
    caminho = Path(caminho or ARQ_VEMOS)
    chave = (str(caminho), caminho.stat().st_mtime if caminho.is_file() else None)
    if chave in _memoria:
        return _memoria[chave]
    if not caminho.is_file():
        raise ValueError(idioma.t("Falta o modelo de velocidades VEMOS. Abra a página GNSS com internet: descarrega-se sozinho."))
    g = {}
    for linha in caminho.read_text("latin-1").splitlines():
        p = linha.split()
        if len(p) not in (4, 6):                       # VEMOS2009: sem as incertezas
            continue
        try:
            lat, lon, vn, ve = (float(v) for v in p[:4])
        except ValueError:
            continue
        g[(round(lat), round(lon))] = (vn, ve)
    _memoria[chave] = g
    return g


def velocidade(lat, lon, grelha=None, modelo=None):
    """(vn, ve) em m/ano: bilinear na célula de 1°; sem um dos cantos, inverso do quadrado da distância dos pontos a
    menos de 1,5°; sem nenhum, ValueError("fora do VEMOS")."""
    g = ler_vemos(arquivo(modelo)) if grelha is None else grelha
    la0, lo0 = math.floor(lat), math.floor(lon)
    cantos = [(la0, lo0), (la0, lo0 + 1), (la0 + 1, lo0), (la0 + 1, lo0 + 1)]
    if all(c in g for c in cantos):
        fa, fo = lat - la0, lon - lo0
        pesos = [(1 - fa) * (1 - fo), (1 - fa) * fo, fa * (1 - fo), fa * fo]
        vn = sum(w * g[c][0] for w, c in zip(pesos, cantos))
        ve = sum(w * g[c][1] for w, c in zip(pesos, cantos))
        return vn, ve
    perto = []
    r = math.ceil(RAIO_GRAUS)
    for a in range(la0 - r, la0 + r + 2):
        for o in range(lo0 - r, lo0 + r + 2):
            if (a, o) in g:
                d = math.hypot(a - lat, o - lon)
                if d < RAIO_GRAUS:
                    perto.append((d, g[(a, o)]))
    if not perto:
        raise ValueError(idioma.t("Posição fora do VEMOS ({lat}, {lon}): sem velocidades a menos de {RAIO_GRAUS}°.", lat=format(lat, '.3f'), lon=format(lon, '.3f'), RAIO_GRAUS=RAIO_GRAUS))
    for d, v in perto:
        if d < 1e-9:
            return v
    pesos = [1 / d ** 2 for d, _ in perto]
    s = sum(pesos)
    return (sum(w * v[0] for w, (_, v) in zip(pesos, perto)) / s,
            sum(w * v[1] for w, (_, v) in zip(pesos, perto)) / s)


def velocidade_ecef(lat, lon, vn, ve):
    """Velocidade horizontal (norte, este; vertical 0) em cartesianas geocêntricas."""
    la, lo = math.radians(lat), math.radians(lon)
    vx = -math.sin(la) * math.cos(lo) * vn - math.sin(lo) * ve
    vy = -math.sin(la) * math.sin(lo) * vn + math.cos(lo) * ve
    vz = math.cos(la) * vn
    return vx, vy, vz


def epoca_decimal(t: datetime):
    ano = t.year
    dias = (datetime(ano + 1, 1, 1) - datetime(ano, 1, 1)).days
    fr = (t - datetime(ano, 1, 1)).total_seconds() / 86400
    return ano + fr / dias


def levar(xyz, v_ecef, t_de, t_para):
    dt = t_para - t_de
    return tuple(a + v * dt for a, v in zip(xyz, v_ecef))
