r"""gnss_descargas.py — Separador GNSS: que ficheiros descarregar para uma sessão, e descarregá-los para a cache.

- RBMC (IBGE): um RINEX 3 diário (15 s, gzip) por dia tocado pela sessão:
  https://servicodados.ibge.gov.br/api/v1/rbmc/dados/rinex3/{estacao}/{ano}/{dia}
- ReNEP (DGT): um zip horário por hora tocada: ftp://ftp.dgterritorio.pt/ReNEP/{EST}/{AAAA}/{MM}/{DD}/{est}{ddd}{h}.zip
  (h = a..x; o código mantém o "_" das estações como BEJ_).
- Efemérides do IGS no BKG (sem login): transmitidas BRDC por dia; precisas SP3 + CLK (só GPS) do produto final ou,
  enquanto não sai (meses), do rápido — cada um guardado com o seu nome.
- ANTEX: igs20.atx.
A janela leva uma margem de cada lado. Tudo em tempo GPS. A cache (%APPDATA%\Vertice\gnss_cache) é partilhada
entre projetos; o que já lá está não se volta a pedir.
"""
import urllib.request
from datetime import datetime, timedelta
from pathlib import Path

import gnss_coord
import perfil
import idioma

PASTA_CACHE = perfil.PASTA / "gnss_cache"
URL_RBMC = "https://servicodados.ibge.gov.br/api/v1/rbmc/dados/rinex3/{est}/{ano}/{doy}"
URL_RENEP = "ftp://ftp.dgterritorio.pt/ReNEP/{EST}/{ano}/{mes:02d}/{dia:02d}/{est}{doy:03d}{h}.zip"
URL_BKG = "https://igs.bkg.bund.de/root_ftp/IGS"
URL_ANTEX = "https://files.igs.org/pub/station/general/igs20.atx"


def _dias(inicio, fim):
    d = datetime(inicio.year, inicio.month, inicio.day)
    while d <= fim:
        yield d
        d += timedelta(days=1)


def ficheiros_estacao(rede, codigo, inicio, fim, margem_min=10):
    a, b = inicio - timedelta(minutes=margem_min), fim + timedelta(minutes=margem_min)
    out = []
    if rede == "RBMC":
        est = codigo.lower()
        for d in _dias(a, b):
            doy = gnss_coord.dia_do_ano(d)
            out.append({"tipo": "estacao", "rede": rede, "codigo": codigo.upper(),
                        "url": URL_RBMC.format(est=est, ano=d.year, doy=f"{doy:03d}"),
                        "nome": f"{est}{doy:03d}_{d.year}.rnx.gz", "pasta": f"RBMC/{codigo.upper()}",
                        "cobre": f"{d.year}-{doy:03d}"})
    elif rede == "ReNEP":
        t = datetime(a.year, a.month, a.day, a.hour)
        while t < b or not out:            # uma hora que só começa no fim da margem não faz falta
            doy = gnss_coord.dia_do_ano(t)
            h = chr(ord("a") + t.hour)
            nome = f"{codigo.lower()}{doy:03d}{h}.zip"
            out.append({"tipo": "estacao", "rede": rede, "codigo": codigo.upper(),
                        "url": URL_RENEP.format(EST=codigo.upper(), ano=t.year, mes=t.month, dia=t.day,
                                                est=codigo.lower(), doy=doy, h=h),
                        "nome": nome, "pasta": f"ReNEP/{codigo.upper()}", "cobre": f"{t.year}-{doy:03d}-{h}"})
            t += timedelta(hours=1)
    else:
        raise ValueError(idioma.t("Rede desconhecida: {rede}", rede=rede))
    return out


def ficheiros_efemerides(inicio, fim, tipo="transmitidas"):
    out = []
    for d in _dias(inicio, fim):
        doy = gnss_coord.dia_do_ano(d)
        chave = f"{d.year}{doy:03d}0000_01D"
        if tipo == "transmitidas":
            nome = f"BRDC00WRD_S_{chave}_MN.rnx.gz"
            out.append({"tipo": "efemerides", "url": f"{URL_BKG}/BRDC/{d.year}/{doy:03d}/{nome}", "nome": nome,
                        "pasta": "efemerides", "cobre": f"{d.year}-{doy:03d}"})
        elif tipo == "precisas":
            return ficheiros_precisas(inicio, fim)
        else:
            raise ValueError(idioma.t("Tipo de efemérides desconhecido: {tipo}", tipo=tipo))
    return out


def ficheiros_precisas(inicio, fim):
    """Órbitas (SP3) e relógios (CLK) do IGS por dia: candidatos final (sai com meses de atraso) e rápido (dia
    seguinte); só GPS. O `descarregar` fica com o primeiro que houver, cada um com o seu nome."""
    out = []
    for d in _dias(inicio, fim):
        doy = gnss_coord.dia_do_ano(d)
        chave, sem = f"{d.year}{doy:03d}0000_01D", gnss_coord.semana_gps(d)
        for produto, fin, rap in (("orbitas", "15M_ORB.SP3.gz", "15M_ORB.SP3.gz"), ("relogios", "30S_CLK.CLK.gz", "05M_CLK.CLK.gz")):
            cand = [{"url": f"{URL_BKG}/products/{sem}/{nome}", "nome": nome, "qualidade": q}
                    for nome, q in ((f"IGS0OPSFIN_{chave}_{fin}", "final"), (f"IGS0OPSRAP_{chave}_{rap}", "rápido"))]
            out.append({"tipo": "precisas", "produto": produto, "candidatos": cand, "nome": cand[0]["nome"],
                        "url": cand[0]["url"], "pasta": "efemerides", "cobre": f"{d.year}-{doy:03d}"})
    return out


def ficheiro_antex():
    return {"tipo": "antex", "url": URL_ANTEX, "nome": "igs20.atx", "pasta": "antex", "cobre": ""}


def _baixar(url, destino, abrir_url):
    parcial = destino.with_name(destino.name + ".parcial")
    try:
        with abrir_url(url, timeout=60) as r, parcial.open("wb") as f:
            while True:
                bloco = r.read(1 << 20)
                if not bloco:
                    break
                f.write(bloco)
        if parcial.stat().st_size == 0:
            raise OSError(idioma.t("ficheiro vazio"))
        parcial.replace(destino)
    finally:
        if parcial.exists():
            parcial.unlink()


def descarregar(itens, abrir_url=urllib.request.urlopen):
    """Descarrega cada item para a cache. Devolve os itens com ficheiro, estado ("ok"/"erro"), erro e url_usada."""
    for it in itens:
        pasta = PASTA_CACHE / it.get("pasta", "outros")
        pasta.mkdir(parents=True, exist_ok=True)
        if it.get("candidatos"):
            _descarregar_candidatos(it, pasta, abrir_url)
            continue
        destino = pasta / it["nome"]
        it["ficheiro"] = str(destino)
        if destino.is_file() and destino.stat().st_size > 0:
            it.update(estado="ok", erro="")
            continue
        erros = []
        for url in [it["url"]] + list(it.get("alternativas", [])):
            try:
                _baixar(url, destino, abrir_url)
                it.update(estado="ok", erro="", url_usada=url)
                break
            except Exception as e:  # noqa: BLE001 — rede, 404, FTP: fica a razão e segue para o próximo
                erros.append(f"{url.rsplit('/', 1)[-1]}: {getattr(e, 'reason', None) or e}")
        else:
            it.update(estado="erro", erro="; ".join(erros))
    return itens


def _descarregar_candidatos(it, pasta, abrir_url):
    """Por ordem: o que já está na cache serve; senão tenta-se descarregar. Fica o primeiro que der."""
    erros = []
    for c in it["candidatos"]:
        destino = pasta / c["nome"]
        try:
            if not (destino.is_file() and destino.stat().st_size > 0):
                _baixar(c["url"], destino, abrir_url)
                it["url_usada"] = c["url"]
            it.update(estado="ok", erro="", nome=c["nome"], url=c["url"], qualidade=c["qualidade"], ficheiro=str(destino))
            return it
        except Exception as e:  # noqa: BLE001 — 404 (ainda não saiu) ou sem rede: passa ao seguinte
            erros.append(f"{c['nome']}: {getattr(e, 'reason', None) or e}")
    it.update(estado="erro", erro="; ".join(erros), ficheiro="")
    return it
