"""gnss_rtklib.py — Vetores estáticos com o RTKLIB-EX (rnx2rtkp): preparar os RINEX, gerar o .conf, correr e ler o .pos.

- juntar_rinex: um só RINEX 3 de observações a partir de vários (as horas da ReNEP, dois dias da RBMC), cortado à
  janela, sem épocas repetidas nem blocos de acontecimentos; pode reduzir o intervalo e os sistemas. O rnx2rtkp não
  aceita vários ficheiros da estação de referência (dá solução flutuante e errada), por isso junta-se sempre aqui.
- processar_vetor: um vetor rover (a base do utilizador) → estação de referência fixa.
Os brutos nunca se alteram: tudo se escreve na pasta de trabalho dada.
"""
import gzip
import math
import shutil
import subprocess
from datetime import datetime, timedelta
from pathlib import Path

import gnss_rinex
import gnss_sugestoes
import idioma

PASTA_BIN = Path(__file__).resolve().parent / "gnss_bin"
RNX2RTKP = PASTA_BIN / "rnx2rtkp.exe"
# vetor por omissão (as opções da sessão e o modo Automático estão no gnss_opcoes.py): só GPS, como num vetor curto
OPCOES = {"elmask": 15, "navsys": 1, "frequencia": "l1+l2", "armode": "fix-and-hold", "ratio": 3.0,
          "ionoopt": "brdc", "tropopt": "saas"}
SISTEMAS_NAVSYS = {"G": 1, "S": 2, "R": 4, "E": 8, "J": 16, "C": 32}


# ------------------------------------------------------------------ RINEX
def _eh_hatanaka(caminho):
    with gnss_rinex._abrir(caminho) as f:
        return b"CRINEX" in f.read(200)


def _linhas(caminho, pasta):
    """As linhas de texto de um RINEX (já sem gz/zip; Hatanaka descomprimido para a pasta)."""
    if _eh_hatanaka(caminho):
        p = gnss_rinex._descomprimir_hatanaka(caminho, pasta)
        if p is None:
            raise ValueError(idioma.t("{caminho}: não foi possível descomprimir este RINEX Hatanaka. "
                                      "O crx2rnx descarrega-se sozinho na página GNSS, com internet.", caminho=Path(caminho).name))
        caminho = p
    return gnss_rinex._abrir(caminho)


def _tempo(linha):
    p = linha[1:29].split()
    seg = float(p[5])
    return datetime(int(p[0]), int(p[1]), int(p[2]), int(p[3]), int(p[4])) + timedelta(seconds=seg)


def _tipos_cabecalho(cab):
    """{sistema: [tipos]} das linhas SYS / # / OBS TYPES (com as de continuação)."""
    tipos, s = {}, None
    for l in cab:
        if l[60:].strip() == "SYS / # / OBS TYPES":
            if l[:1].strip():
                s = l[0]
                tipos[s] = []
            if s:
                tipos[s] += l[7:60].split()
    return tipos


def _ler_cab(caminho, pasta):
    with _linhas(caminho, pasta) as fb:
        cab = []
        for l in fb:
            l = l.decode("ascii", "replace").rstrip("\r\n")
            cab.append(l)
            if l[60:].strip() == "END OF HEADER":
                break
    versao = next((l[:9] for l in cab if l[60:].strip() == "RINEX VERSION / TYPE"), "")
    try:
        versao = float(versao)
    except ValueError:
        versao = None
    if versao is None or versao < 3:
        raise ValueError(idioma.t("{caminho}: só RINEX 3 se junta ou corta aqui (este é {versao}).", caminho=Path(caminho).name, versao=versao))
    return cab


def _linhas_tipos(s, tipos):
    out = []
    for k in range(0, max(len(tipos), 1), 13):
        ini = f"{s}  {len(tipos):3d}" if k == 0 else " " * 6
        out.append((ini + "".join(" " + x for x in tipos[k:k + 13])).ljust(60) + "SYS / # / OBS TYPES")
    return out


def _remapear(l, mapa, n):
    """Linha de satélite com os campos (16 caracteres) postos na ordem da união dos tipos."""
    campos = [" " * 16] * n
    for i, destino in enumerate(mapa):
        v = l[3 + 16 * i:3 + 16 * (i + 1)]
        if v:
            campos[destino] = v.ljust(16)
    return (l[:3] + "".join(campos)).rstrip()


def _cortes(lista):
    """[(sat, início|None, fim|None)] a partir das opções (datas ISO)."""
    return [(c["sat"], datetime.fromisoformat(c["inicio"]) if c.get("inicio") else None,
             datetime.fromisoformat(c["fim"]) if c.get("fim") else None) for c in (lista or [])]


def _cortado(sat, t, cortes):
    return any(s == sat and (a is None or t >= a) and (b is None or t <= b) for s, a, b in cortes)


def juntar_rinex(caminhos, destino, inicio=None, fim=None, intervalo=None, sistemas=None, cortes=None):
    """Junta RINEX 3 de observações (por ordem de tempo) num só, em `destino`. Devolve o caminho.
    cortes: [{sat, inicio, fim}] (gnss_opcoes) — as observações desses satélites nesses períodos ficam de fora.
    Se os ficheiros não têm os mesmos tipos de observação (as horas da ReNEP mudam os do BeiDou), o cabeçalho leva,
    por sistema, a união dos tipos e as linhas de cada ficheiro são postas nessa ordem."""
    destino = Path(destino)
    caminhos = [Path(c) for c in caminhos]
    cabs = [_ler_cab(c, destino.parent) for c in caminhos]
    uniao = {}
    for cab in cabs:
        for s, tipos in _tipos_cabecalho(cab).items():
            u = uniao.setdefault(s, [])
            u += [x for x in tipos if x not in u]
    ultimo, t = None, None
    cortes = _cortes(cortes)
    with open(destino, "w", encoding="ascii", errors="replace", newline="\n") as o:
        o.write("".join(x + "\n" for x in _cabecalho_saida(cabs[0], intervalo, sistemas, uniao)))
        for c, cab in zip(caminhos, cabs):
            mapas = {s: [uniao[s].index(x) for x in tipos]
                     for s, tipos in _tipos_cabecalho(cab).items() if tipos != uniao[s]}
            with _linhas(c, destino.parent) as fb:
                linhas = (l.decode("ascii", "replace").rstrip("\r\n") for l in fb)
                for l in linhas:
                    if l[60:].strip() == "END OF HEADER":
                        break
                bloco, manter = [], False
                for l in linhas:
                    if l.startswith(">"):
                        _escrever_bloco(o, bloco)
                        bloco, manter = [], False
                        flag = l[31:32].strip()
                        n = int(l[32:35]) if l[32:35].strip().isdigit() else 0
                        if flag not in ("", "0", "1"):
                            for _ in range(n):          # acontecimento: salta as n linhas seguintes
                                next(linhas, None)
                            continue
                        t = _tempo(l)
                        if (inicio and t < inicio) or (fim and t > fim) or (ultimo and t <= ultimo):
                            continue
                        if intervalo:
                            s = t.hour * 3600 + t.minute * 60 + t.second + t.microsecond / 1e6
                            r = s % intervalo
                            if min(r, intervalo - r) > 1e-3:
                                continue
                        ultimo, manter, bloco = t, True, [l]
                    elif manter and l[:1].strip() and (not sistemas or l[0] in sistemas) \
                            and not (cortes and _cortado(l[:3].replace(" ", "0"), t, cortes)):
                        bloco.append(_remapear(l, mapas[l[0]], len(uniao[l[0]])) if l[0] in mapas else l)
                _escrever_bloco(o, bloco)
    return destino


def _escrever_bloco(o, bloco):
    if not bloco:
        return
    l = bloco[0]
    o.write(l[:32] + "%3d" % (len(bloco) - 1) + l[35:] + "\n")
    o.write("".join(x + "\n" for x in bloco[1:]))


def _cabecalho_saida(cab, intervalo, sistemas, uniao=None):
    out, tipos_escritos = [], False
    for l in cab:
        et = l[60:].strip()
        if et == "SYS / # / OBS TYPES":
            if not tipos_escritos:          # a lista (união) escreve-se toda no lugar da primeira linha
                for s, tipos in (uniao or _tipos_cabecalho(cab)).items():
                    if not sistemas or s in sistemas:
                        out += _linhas_tipos(s, tipos)
                tipos_escritos = True
            continue
        elif et in ("TIME OF LAST OBS",):
            continue
        elif et == "INTERVAL" and intervalo:
            l = f"{intervalo:10.3f}".ljust(60) + "INTERVAL"
        out.append(l)
    return out


# ------------------------------------------------------------------ ANTEX, .conf, .pos
def _nome_antena(antena):
    p = (antena or "").split()
    if not p:
        return ""
    return f"{p[0]:<16}{(p[1] if len(p) > 1 else 'NONE'):<4}"


def antenas_antex(caminho_antex):
    nomes = set()
    abrir = gzip.open if str(caminho_antex).lower().endswith(".gz") else open
    with abrir(caminho_antex, "rt", encoding="ascii", errors="replace") as f:
        for l in f:
            if l[60:].strip() == "TYPE / SERIAL NO":
                nomes.add(_nome_antena(l[:20]))
    return nomes


def antena_no_antex(antena, antex):
    return bool(antena) and _nome_antena(antena) in antenas_antex(antex)


def _ant2(o):
    """Antena da estação fixa: "*" = a do cabeçalho do RINEX (estações RBMC/ReNEP); com `antena_base` (rover contra a
    base do utilizador) usa-se a antena e a altura vertical dadas (antena "" = sem correções de antena)."""
    if "antena_base" not in o:
        return [("ant2-anttype", "*")]
    return [("ant2-anttype", _nome_antena(o["antena_base"])), ("ant2-antdele", "0.0000"), ("ant2-antdeln", "0.0000"),
            ("ant2-antdelu", f"{float(o.get('altura_base') or 0):.4f}")]


def escrever_conf(base_xyz, antena_rover, altura_rover, antex, opcoes=None):
    """antena_rover "" = sem correções de antena (altura já ao centro de fase)."""
    o = dict(OPCOES, **(opcoes or {}))
    v = [("pos1-posmode", "static"), ("pos1-frequency", o["frequencia"]), ("pos1-soltype", "combined"),
         ("pos1-elmask", f"{o['elmask']:g}"), ("pos1-dynamics", "off"), ("pos1-tidecorr", "off"),
         ("pos1-ionoopt", o["ionoopt"]), ("pos1-tropopt", o["tropopt"]), ("pos1-sateph", "brdc"),
         ("pos1-navsys", str(o["navsys"])),
         ("pos2-armode", o["armode"]), ("pos2-gloarmode", "off"), ("pos2-arthres", f"{o['ratio']:g}"),
         ("out-solformat", "xyz"), ("out-outhead", "on"), ("out-outopt", "on"), ("out-solstatic", "single"),
         ("out-timesys", "gpst"), ("out-outstat", "residual"),
         ("ant1-anttype", _nome_antena(antena_rover)), ("ant1-antdele", "0.0000"), ("ant1-antdeln", "0.0000"),
         ("ant1-antdelu", f"{float(altura_rover or 0):.4f}"),
         *(_ant2(o)), ("ant2-postype", "xyz"),
         ("ant2-pos1", f"{base_xyz[0]:.4f}"), ("ant2-pos2", f"{base_xyz[1]:.4f}"), ("ant2-pos3", f"{base_xyz[2]:.4f}"),
         ("file-satantfile", str(antex)), ("file-rcvantfile", str(antex))]
    return "".join(f"{k:<19}={val}\n" for k, val in v)


def ler_serie(caminho):
    """Todas as soluções do .pos (formato xyz): [(datetime GPS, [x, y, z], q, ns)]."""
    out = []
    caminho = Path(caminho)
    if not caminho.is_file():
        return out
    with open(caminho, encoding="ascii", errors="replace") as f:
        for l in f:
            if not l.strip() or l.startswith("%"):
                continue
            p = l.split()
            try:
                t = datetime.strptime(p[0] + " " + p[1][:8], "%Y/%m/%d %H:%M:%S")
                out.append((t, [float(v) for v in p[2:5]], int(p[5]), int(p[6])))
            except (ValueError, IndexError):
                continue
    return out


def ler_pos(caminho):
    """Última solução do .pos (formato xyz): {xyz, q, ns, cov 3×3, ratio}; None se não há."""
    caminho = Path(caminho)
    if not caminho.is_file():
        return None
    ultima = None
    with open(caminho, encoding="ascii", errors="replace") as f:
        for l in f:
            if l.strip() and not l.startswith("%"):
                ultima = l
    if ultima is None:
        return None
    p = ultima.split()
    try:
        x, y, z = (float(v) for v in p[2:5])
        q, ns = int(p[5]), int(p[6])
        sx, sy, sz, sxy, syz, szx = (float(v) for v in p[7:13])
        ratio = float(p[14]) if len(p) > 14 else None
    except (ValueError, IndexError):
        return None
    c = lambda s: s * abs(s)  # noqa: E731  (o RTKLIB escreve sinal·√|cov|)
    cov = [[sx * sx, c(sxy), c(szx)], [c(sxy), sy * sy, c(syz)], [c(szx), c(syz), sz * sz]]
    return {"xyz": [x, y, z], "q": q, "ns": ns, "cov": cov, "ratio": ratio}


def correr(args, pasta):
    r = subprocess.run([str(a) for a in args], cwd=str(pasta), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                       timeout=1200, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    return r.returncode


def _descomprimido(caminho, pasta):
    caminho = Path(caminho)
    if caminho.suffix.lower() != ".gz":
        return caminho
    destino = Path(pasta) / caminho.stem
    with gzip.open(caminho, "rb") as f, open(destino, "wb") as o:
        shutil.copyfileobj(f, o, 1 << 20)
    return destino


def _hora(t):
    return t.strftime("%Y/%m/%d"), t.strftime("%H:%M:%S")


def processar_vetor(rover, base_obs, navs, base_xyz, antena_rover, altura_rover, antex, inicio, fim, pasta,
                    opcoes=None, diagnostico=False):
    """Um vetor estático rover → estação fixa em base_xyz. Devolve {ok, q, ns, ratio, xyz, cov, avisos, residuos, erro?}
    (residuos: por satélite e bloco de tempo, gnss_sugestoes.resumir_stat).
    diagnostico=True junta `dgps` (a solução só por código diferencial, para confirmar a de fase) e `snr` (o sinal
    médio do GPS L1 no rover e na base)."""
    pasta = Path(pasta)
    avisos = []
    out = {"ok": False, "q": None, "ns": None, "ratio": None, "xyz": None, "cov": None, "avisos": avisos}
    if not RNX2RTKP.is_file() and correr is _correr_original:
        out["erro"] = idioma.t("Falta o programa de cálculo RTKLIB. Abra a página GNSS com internet: descarrega-se sozinho.")
        return out
    if antena_rover and _nome_antena(antena_rover) not in antenas_antex(antex):
        avisos.append(idioma.t("A antena {antena} não está no ANTEX: sem correção do centro de fase.", antena=antena_rover or idioma.t("(sem nome)")))
    try:
        rover = Path(rover)
        o = opcoes or {}
        if _versao(rover) >= 3:
            rov = juntar_rinex([rover], pasta / "rover.rnx", inicio, fim, cortes=o.get("cortes"))
        else:
            rov = _descomprimido_rinex(rover, pasta / "rover.rnx")
            if o.get("cortes"):
                avisos.append(idioma.t("Os cortes de satélites só se aplicam a RINEX 3: este ficheiro foi sem eles."))
        bas = juntar_rinex(base_obs, pasta / "base.rnx", inicio, fim, cortes=o.get("cortes_base"))
    except ValueError as e:
        out["erro"] = str(e)
        return out
    nav = [_descomprimido(n, pasta) for n in navs]
    conf = pasta / "vetor.conf"
    conf.write_text(escrever_conf(base_xyz, antena_rover, altura_rover, antex, opcoes), "ascii")
    pos = pasta / "vetor.pos"
    ts, te = _hora(inicio), _hora(fim)
    o = dict(OPCOES, **(opcoes or {}))
    ti = ["-ti", f"{o['intervalo']:g}"] if o.get("intervalo") else []
    correr([RNX2RTKP, "-k", conf, "-ts", *ts, "-te", *te, *ti, "-o", pos, rov, bas, *nav], pasta)
    r = ler_pos(pos)
    if r is None:
        out["erro"] = idioma.t("O RTKLIB não deu solução (sem solução: poucos satélites comuns ou dados que não se cruzam).")
        return out
    out.update(r, ok=True, residuos=gnss_sugestoes.resumir_stat(str(pos) + ".stat"))
    if r["q"] != 1:
        avisos.append(idioma.t("Solução flutuante (ambiguidades não fixadas): precisão de decímetros."))
    if diagnostico:
        conf_d = pasta / "dgps.conf"
        conf_d.write_text(escrever_conf(base_xyz, antena_rover, altura_rover, antex, opcoes)
                          .replace("pos1-posmode       =static", "pos1-posmode       =dgps")
                          .replace("out-solstatic      =single", "out-solstatic      =all"), "ascii")
        pos_d = pasta / "dgps.pos"
        correr([RNX2RTKP, "-k", conf_d, "-ts", *ts, "-te", *te, *ti, "-o", pos_d, rov, bas, *nav], pasta)
        out["dgps"] = resumo_dgps(ler_serie(pos_d))
        out["snr"] = {"rover": snr_medio(rov), "base": snr_medio(bas)}
    return out


def resumo_dgps(serie):
    """Mediana (XYZ) das posições por código diferencial e a dispersão (desvio padrão E/N/U, m); None sem dados."""
    pts = [xyz for _, xyz, q, _ in serie if q in (1, 2, 4)]
    if len(pts) < 3:
        return None
    med = [sorted(c)[len(c) // 2] for c in zip(*pts)]
    lon = math.atan2(med[1], med[0])
    lat = math.atan2(med[2], math.hypot(med[0], med[1]))      # geocêntrica: chega para a dispersão
    sl, cl, sf, cf = math.sin(lon), math.cos(lon), math.sin(lat), math.cos(lat)
    enu = []
    for x in pts:
        d = [x[k] - med[k] for k in range(3)]
        enu.append((-sl * d[0] + cl * d[1], -sf * cl * d[0] - sf * sl * d[1] + cf * d[2],
                    cf * cl * d[0] + cf * sl * d[1] + sf * d[2]))
    n = len(enu)
    disp = [math.sqrt(sum(v[k] ** 2 for v in enu) / n) for k in range(3)]
    return {"xyz": med, "disp_enu": disp, "n": n}


def snr_medio(caminho):
    """Sinal médio (dB-Hz) do GPS na 1.ª frequência de um RINEX 3 de observações; None se não há."""
    try:
        cab = _ler_cab(caminho, Path(caminho).parent)
    except ValueError:
        return None
    tipos = _tipos_cabecalho(cab).get("G") or []
    i = next((k for k, t in enumerate(tipos) if t.startswith("S1")), None)
    if i is None:
        return None
    soma, n = 0.0, 0
    with open(caminho, encoding="ascii", errors="replace") as f:
        for l in f:
            if l[:1] == "G" and l[1:3].strip().isdigit():
                try:
                    v = float(l[3 + 16 * i:3 + 16 * i + 14])
                except ValueError:
                    continue
                if v > 0:
                    soma, n = soma + v, n + 1
    return soma / n if n else None


# ------------------------------------------------------------------ PPP (fase 2b)
OPCOES_PPP = {"elmask": 10, "navsys": 1, "frequencia": "l1+l2", "intervalo": 30}


def escrever_conf_ppp(antena, altura, antex, opcoes=None):
    """`.conf` do PPP estático: só GPS (os produtos do IGS são só GPS), iono-free, troposfera e gradientes estimados,
    marés sólidas (pos1-tidecorr tem de ser numérico: com "on" não entram), PCV, wind-up e eclipses; ambiguidades
    flutuantes (o RTKLIB não as fixa em PPP)."""
    o = dict(OPCOES_PPP, **(opcoes or {}))
    v = [("pos1-posmode", "ppp-static"), ("pos1-frequency", o["frequencia"]), ("pos1-soltype", "forward"),
         ("pos1-elmask", f"{o['elmask']:g}"), ("pos1-dynamics", "off"), ("pos1-tidecorr", "1"),
         ("pos1-ionoopt", "dual-freq"), ("pos1-tropopt", "est-ztdgrad"), ("pos1-sateph", "precise"),
         ("pos1-navsys", str(o["navsys"])), ("pos1-posopt1", "on"), ("pos1-posopt2", "on"), ("pos1-posopt3", "on"),
         ("pos1-posopt4", "on"), ("pos2-armode", "off"),
         ("out-solformat", "xyz"), ("out-outhead", "on"), ("out-outopt", "on"), ("out-solstatic", "all"),
         ("out-timesys", "gpst"),
         ("ant1-anttype", _nome_antena(antena)), ("ant1-antdele", "0.0000"), ("ant1-antdeln", "0.0000"),
         ("ant1-antdelu", f"{float(altura or 0):.4f}"),
         ("file-satantfile", str(antex)), ("file-rcvantfile", str(antex))]
    return "".join(f"{k:<19}={val}\n" for k, val in v)


def processar_ppp(rover, navs, sp3s, clks, antena, altura, antex, inicio, fim, pasta, opcoes=None):
    """PPP estático do rover. Devolve {ok, q, ns, xyz, cov, avisos, erro?} (q 6 = PPP)."""
    pasta = Path(pasta)
    o = dict(OPCOES_PPP, **(opcoes or {}))
    avisos = []
    out = {"ok": False, "q": None, "ns": None, "xyz": None, "cov": None, "avisos": avisos}
    if not RNX2RTKP.is_file() and correr is _correr_original:
        out["erro"] = idioma.t("Falta o programa de cálculo RTKLIB. Abra a página GNSS com internet: descarrega-se sozinho.")
        return out
    antex = _descomprimido(antex, pasta)
    if antena and _nome_antena(antena) not in antenas_antex(antex):
        avisos.append(idioma.t("A antena {antena} não está no ANTEX: sem correção do centro de fase.", antena=antena or idioma.t("(sem nome)")))
    try:
        rover = Path(rover)
        if _versao(rover) >= 3:
            rov = juntar_rinex([rover], pasta / "rover_ppp.rnx", inicio, fim, intervalo=o["intervalo"], sistemas="G",
                               cortes=o.get("cortes"))
        else:
            rov = _descomprimido_rinex(rover, pasta / "rover_ppp.rnx")
            if o.get("cortes"):
                avisos.append(idioma.t("Os cortes de satélites só se aplicam a RINEX 3: este ficheiro foi sem eles."))
    except ValueError as e:
        out["erro"] = str(e)
        return out
    extra = [_descomprimido(f, pasta) for f in (*navs, *sp3s, *clks)]
    conf = pasta / "ppp.conf"
    conf.write_text(escrever_conf_ppp(antena, altura, antex, o), "ascii")
    pos = pasta / "ppp.pos"
    ti = ["-ti", f"{o['intervalo']:g}"] if o.get("intervalo") else []
    correr([RNX2RTKP, "-k", conf, "-ts", *_hora(inicio), "-te", *_hora(fim), *ti, "-o", pos, rov, *extra], pasta)
    r = ler_pos(pos)
    if r is None or r["q"] != 6:
        out["erro"] = idioma.t("O RTKLIB não deu solução PPP (faltam produtos para a janela, ou poucos satélites GPS).")
        return out
    out.update(r, ok=True, serie=[(t, xyz) for t, xyz, q, _ in ler_serie(pos) if q == 6])
    return out


def _versao(caminho):
    # o cabeçalho do Hatanaka está em claro: não se descomprime (dois cálculos ao mesmo tempo pisavam-se)
    with gnss_rinex._abrir(caminho) as f:
        for l in f:
            l = l.decode("ascii", "replace")
            if l[60:].strip() == "RINEX VERSION / TYPE":
                try:
                    return float(l[:9])
                except ValueError:
                    return 0
            if l[60:].strip() == "END OF HEADER":
                break
    return 0


def _descomprimido_rinex(caminho, destino):
    with _linhas(caminho, Path(destino).parent) as f, open(destino, "wb") as o:
        shutil.copyfileobj(f, o, 1 << 20)
    return Path(destino)


_correr_original = correr
