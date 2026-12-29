r"""gnss_rinex.py — Separador GNSS: ler um RINEX de observações (2.11 e 3.x).

ler_cabecalho(caminho) devolve o cabeçalho (marcador, recetor, antena e altura, posição aproximada) e o que sai das
épocas: início, fim, número de épocas, intervalo e sistemas. As épocas leem-se em fluxo, linha a linha (um RINEX de
um dia inteiro a 1 s não entra todo na memória). Aceita .gz, .zip (o primeiro ficheiro de observações lá dentro) e
Hatanaka (.crx / .??d): o cabeçalho lê-se direto; as épocas só com o crx2rnx em gnss_bin\ (gnss_preparar.py).
Os tempos são tempo GPS, tal como estão no ficheiro.
"""
import contextlib
import gzip
import io
import math
import re
import shutil
import subprocess
import tempfile
import zipfile
from collections import Counter
from datetime import datetime, timedelta
from pathlib import Path

import gnss_coord
import idioma

CRX2RNX = Path(__file__).resolve().parent / "gnss_bin" / "crx2rnx.exe"
_EXT_OBS = re.compile(r"(\.rnx|\.obs|\.crx|\.\d\d[od])$", re.I)


def _membro_zip(z):
    """O RINEX de observações dentro de um zip (pelo nome; senão pelo início do conteúdo)."""
    membros = [m for m in z.namelist() if not m.endswith("/")]
    escolhido = next((m for m in membros if _EXT_OBS.search(m.lower().removesuffix(".gz"))), None)
    if escolhido is None:
        for m in membros:
            with z.open(m) as f:
                cab = f.read(400)
            if b"OBSERVATION DATA" in cab or b"CRINEX" in cab:
                return m
        raise ValueError(idioma.t("O zip não tem nenhum RINEX de observações."))
    return escolhido


@contextlib.contextmanager
def _abrir(caminho):
    """O RINEX como fluxo binário, já sem o .gz e tirado do .zip (o .Z do Unix não é suportado). Nunca o lê todo."""
    caminho = Path(caminho)
    with contextlib.ExitStack() as pilha:
        if caminho.name.lower().endswith(".zip"):
            z = pilha.enter_context(zipfile.ZipFile(caminho))
            m = _membro_zip(z)
            f = pilha.enter_context(z.open(m))
            if m.lower().endswith(".gz"):
                f = pilha.enter_context(gzip.GzipFile(fileobj=f))
        else:
            f = pilha.enter_context(caminho.open("rb"))
            if f.read(2) == b"\x1f\x8b":
                f.seek(0)
                f = pilha.enter_context(gzip.GzipFile(fileobj=f))
            else:
                f.seek(0)
        yield f


def _data(campos):
    """[ano, mês, dia, hora, min, seg] (texto) → datetime; ano de 2 dígitos: ≥ 80 → 19xx."""
    a, m, d, hh, mi = (int(float(c)) for c in campos[:5])
    s = float(campos[5])
    if a < 100:
        a += 1900 if a >= 80 else 2000
    return datetime(a, m, d, hh, mi) + timedelta(seconds=s)


def _iso(t):
    return t.replace(microsecond=0).isoformat() if t else None


def _num(t):
    try:
        return float(t)
    except ValueError:
        return None


def _cabecalho(linhas):
    """Lê o cabeçalho; devolve (dict, n_linhas_lidas)."""
    c = {"versao": None, "tipo": None, "marcador": "", "recetor": "", "antena": "", "altura_antena": None,
         "delta_hen": None, "xyz": None, "inicio_cab": None, "fim_cab": None, "intervalo_cab": None,
         "sistemas_cab": [], "n_obs_v2": None, "crinex": False}
    n = 0
    for linha in linhas:
        n += 1
        linha = linha.rstrip("\r\n")
        et = linha[60:].strip()
        v = linha[:60]
        if et == "CRINEX VERS   / TYPE":
            c["crinex"] = True
        elif et == "RINEX VERSION / TYPE":
            c["versao"] = _num(v[:9].strip())
            c["tipo"] = v[20:21].strip()
            if c["versao"] and c["versao"] < 3 and v[40:41].strip():
                c["sistemas_cab"] = [v[40:41].strip()] if v[40:41].strip() != "M" else []
        elif et == "MARKER NAME":
            c["marcador"] = v.strip()
        elif et == "REC # / TYPE / VERS":
            c["recetor"] = v[20:40].strip()
        elif et == "ANT # / TYPE":
            c["antena"] = v[20:40].strip()
        elif et == "APPROX POSITION XYZ":
            xyz = [_num(v[i:i + 14]) for i in (0, 14, 28)]
            if all(x is not None for x in xyz) and math.hypot(*xyz) > 1000:
                c["xyz"] = xyz
        elif et == "ANTENNA: DELTA H/E/N":
            d = [_num(v[i:i + 14]) for i in (0, 14, 28)]
            c["delta_hen"] = [x or 0.0 for x in d]
            c["altura_antena"] = c["delta_hen"][0]
        elif et == "INTERVAL":
            c["intervalo_cab"] = _num(v[:10])
        elif et == "TIME OF FIRST OBS":
            c["inicio_cab"] = _data(v[:43].split())
        elif et == "TIME OF LAST OBS":
            c["fim_cab"] = _data(v[:43].split())
        elif et == "SYS / # / OBS TYPES" and v[:1].strip():
            if v[0] not in c["sistemas_cab"]:
                c["sistemas_cab"].append(v[0])
        elif et == "# / TYPES OF OBSERV" and v[:6].strip():
            c["n_obs_v2"] = int(v[:6])
        elif et == "END OF HEADER":
            break
    return c, n


def _epocas_v3(linhas):
    """Gera (datetime, [sistemas]) das épocas de observação de um RINEX 3."""
    t, sis = None, set()
    for linha in linhas:
        if linha.startswith(">"):
            if t is not None:
                yield t, sis
            flag = linha[31:32].strip()              # coluna fixa: nos acontecimentos (2–5) a data pode vir em branco
            flag = int(flag) if flag.isdigit() else 0
            t = _data(linha[1:].split()[:6]) if flag in (0, 1, 6) else None
            sis = set()
        elif t is not None and linha[:1].isalpha():
            sis.add(linha[0])
    if t is not None:
        yield t, sis


def _epocas_v2(linhas, n_obs):
    """Gera (datetime, [sistemas]) de um RINEX 2.11 contando as linhas de cada época."""
    por_sat = max(1, math.ceil((n_obs or 1) / 5))
    it = iter(linhas)
    for linha in it:
        if len(linha) < 32 or not linha[1:3].strip():
            continue
        try:
            flag = int(linha[28:29] or 0)
            n_sat = int(linha[29:32])
        except ValueError:
            continue
        if flag in (2, 3, 4, 5):                     # acontecimentos: n_sat = linhas especiais a saltar
            for _ in range(n_sat):
                next(it, None)
            continue
        sats = linha[32:68]
        for _ in range(math.ceil(n_sat / 12) - 1):
            sats += (next(it, "") or "")[32:68]
        sis = {sats[i] if sats[i] != " " else "G" for i in range(0, min(len(sats), n_sat * 3), 3) if sats[i:i + 3].strip()}
        for _ in range(n_sat * por_sat):
            next(it, None)
        yield _data(linha[:26].split()), sis


def _texto(fluxo):
    return io.TextIOWrapper(fluxo, encoding="ascii", errors="replace", newline=None)


def _descomprimir_hatanaka(caminho, tmp):
    """Descomprime para um ficheiro temporário (crx2rnx pela entrada e saída padrão). Devolve o caminho ou None."""
    if not CRX2RNX.is_file():
        return None
    entrada, saida = Path(tmp) / "obs.crx", Path(tmp) / "obs.rnx"
    with _abrir(caminho) as f, entrada.open("wb") as d:
        shutil.copyfileobj(f, d, 1 << 20)
    with entrada.open("rb") as e, saida.open("wb") as s:
        r = subprocess.run([str(CRX2RNX)], stdin=e, stdout=s, stderr=subprocess.DEVNULL, timeout=1200,
                           creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    return saida if r.returncode == 0 and saida.stat().st_size > 0 else None


def ler_cabecalho(caminho):
    with _abrir(caminho) as f:
        c, _ = _cabecalho(_texto(f))
    avisos = []
    if c["versao"] is None:
        raise ValueError(idioma.t("Não é um RINEX (falta a linha RINEX VERSION / TYPE)."))
    if c["tipo"] and c["tipo"] != "O":
        raise ValueError(idioma.t("Este RINEX não é de observações (tipo {tipo}).", tipo=c["tipo"]))
    inicio = fim = None
    n_epocas = None
    intervalo = c["intervalo_cab"]
    sistemas = list(c["sistemas_cab"])
    with tempfile.TemporaryDirectory() as tmp, contextlib.ExitStack() as pilha:
        corpo = caminho
        if c["crinex"]:
            corpo = _descomprimir_hatanaka(caminho, tmp)
            if corpo is None:
                avisos.append(idioma.t("Ficheiro Hatanaka (.crx): só se leu o cabeçalho. Falta o crx2rnx, que se descarrega sozinho"
                                       " na página GNSS com internet, ou o ficheiro está estragado."))
        if corpo is not None:
            linhas = _texto(pilha.enter_context(_abrir(corpo)))
            _, _ = _cabecalho(linhas)                  # avança até ao fim do cabeçalho
            gerador = _epocas_v3(linhas) if c["versao"] >= 3 else _epocas_v2(linhas, c["n_obs_v2"])
            n_epocas, difs, sis = 0, Counter(), set()
            anterior = None
            for t, s in gerador:
                n_epocas += 1
                sis |= s
                if inicio is None:
                    inicio = t
                if anterior is not None and len(difs) < 50000:
                    difs[round((t - anterior).total_seconds(), 3)] += 1
                anterior = fim = t
            if sis:
                sistemas = sorted(sis, key=lambda x: "GRECJIS".find(x) if x in "GRECJIS" else 99)
            if not intervalo and difs:
                intervalo = difs.most_common(1)[0][0]
            if n_epocas == 0:
                avisos.append(idioma.t("O RINEX não tem épocas de observação."))
    if inicio is None:
        inicio = c["inicio_cab"]
    if fim is None:
        fim = c["fim_cab"]
    if intervalo is not None and float(intervalo).is_integer():
        intervalo = int(intervalo)
    lat = lon = h = None
    if c["xyz"]:
        lat, lon, h = gnss_coord.ecef_para_geod(*c["xyz"])
    else:
        avisos.append(idioma.t("RINEX sem posição aproximada (APPROX POSITION XYZ): não dá para pôr no mapa nem sugerir estações."))
    return {"versao": c["versao"], "tipo": c["tipo"] or "O", "marcador": c["marcador"], "recetor": c["recetor"],
            "antena": c["antena"], "altura_antena": c["altura_antena"], "delta_hen": c["delta_hen"],
            "xyz": c["xyz"], "lat": lat, "lon": lon, "h": h, "inicio": _iso(inicio), "fim": _iso(fim),
            "intervalo": intervalo, "n_epocas": n_epocas, "sistemas": sistemas, "avisos": avisos}
