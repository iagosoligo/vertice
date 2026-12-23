r"""gnss.py — Separador GNSS do projeto (gnss.html): sessões RINEX, estações de referência e descargas.

Os dados ficam em projetos/<id>/gnss/: gnss.json (sessões) e brutos/ (cópias dos RINEX importados; o original nunca
muda). As descargas (estações, efemérides, ANTEX) vão para a cache partilhada (gnss_descargas.PASTA_CACHE).

Rotas:
  GET  /api/gnss/estado?projeto=       → {sessoes (com as proximas de cada uma), ferramentas}
  GET  /api/gnss/proximas?lat=&lon=    → {estacoes}
  POST /api/gnss/importar  {projeto, caminho?}   (sem caminho abre a janela do Windows)
  POST /api/gnss/sessao    {projeto, id, nome?, estacoes?, altura_antena?}
  POST /api/gnss/descarregar {projeto, id}
  POST /api/gnss/apagar    {projeto, id}
  POST /api/gnss/processar {projeto, id}          (fase 2a: base por triangulação → sessao.base)
  POST /api/gnss/ppp       {projeto, id}          (fase 2b: base por PPP → sessao.ppp; descarrega os produtos)
  POST /api/gnss/sessao    … fixa: {e, n, z, cota: "h"|"H", nota} | null  (coordenada conhecida da base; gnss_rover.fixa)
  POST /api/gnss/preparar  (descarrega as ferramentas e listas que faltem neste computador; pode demorar minutos)
  POST /api/gnss/ibge_ppp  {projeto, id}          (abre a página do IBGE-PPP e mostra o RINEX no Explorador)
  POST /api/gnss/relatorio {projeto, id, abrir?}  → gnss/relatorios/<id>.html (e abre-o)
  POST /api/gnss/sessao    … antes: {e, n, h} | null  (posição usada no campo, no sistema de saída da base)
  POST /api/gnss/sessao    … opcoes: {…} (junta-se às atuais; gnss_opcoes) | null (repõe o Automático)
  POST /api/gnss/sessao    … ibge: {e, n, h} | null  (resultado do IBGE-PPP, escrito à mão, para comparar)
  POST /api/gnss/verificar {projeto, id}          (antena parada?, períodos parados, falhas: gnss_verificar.py)
  POST /api/gnss/importar  … caminhos: [..] (vários de uma vez; sem caminho a janela deixa escolher vários). Um RINEX
                           dentro da janela de uma base (gnss_rover.sugerir_base) entra como rover dessa base.
  POST /api/gnss/sessao    … papel: "base" | "rover", base_id (rover), coord_rovers (base: gnss_rover.FONTES)
  POST /api/gnss/rover     {projeto, id} (um rover) | {projeto, base_id} (todos os rovers dessa base) → sessao.rover
As sessões de rover vêm com `ponto` (base escolhida + vetor, calculado na hora: gnss_rover.coordenadas) e as de base
com `coord_base_rovers` (a coordenada da base que os rovers usam).
Fase 4 (gnss_rtk.py, gnss_saidas.py); o estado traz também `rtk` (levantamentos com a translação) e `pontos` (finais):
  POST /api/gnss/rtk/importar  {projeto, caminhos?}  (CSV da coletora; sem caminhos abre a janela) → d["rtk"]
  POST /api/gnss/rtk/alterar   {projeto, id, grupo, base_id?: id|null, base_rtk?: {e, n, h}|null}
  POST /api/gnss/rtk/apagar    {projeto, id}
  POST /api/gnss/rtk/relatorio {projeto, id, abrir?} → gnss/relatorios/rtk_<id>.html
  POST /api/gnss/saidas        {projeto, acao: csv|txt|pontos|sigef, abrir?}
  POST /api/gnss/partes        {projeto, id, metodo: base|ppp} → sessao[metodo].partes (gnss_partes.py)
  POST /api/gnss/satelites     {projeto, id} → {mapa} (satélites × tempo; os cortes gravam-se em opcoes.cortes)
Processar e PPP verificam primeiro a sessão (se ainda não foi verificada) e recusam-se se a antena se mexeu sem se ter
escolhido uma janela.
"""
import math
import shutil
import tempfile
import uuid
from datetime import datetime
from pathlib import Path

import gnss_base
import gnss_descargas
import gnss_estacoes
import gnss_opcoes
import gnss_partes
import gnss_ppp
import gnss_referenciais
import gnss_rede
import gnss_relatorio
import gnss_preparar
import geoide
import gnss_rinex
import gnss_rover
import gnss_rtk
import gnss_saidas
import gnss_sugestoes
import gnss_satelites
import gnss_verificar
import projeto_dados
import idioma

TIPOS_RINEX = [("RINEX de observações", "*.rnx *.obs *.??o *.crx *.??d *.gz *.zip"), ("Todos", "*.*")]
N_SUGERIDAS = 3
URL_IBGE_PPP = ("https://www.ibge.gov.br/geociencias/informacoes-sobre-posicionamento-geodesico/"
                "servicos-para-posicionamento-geodesico/16334-servico-online-para-pos-processamento-de-dados-gnss-ibge-ppp.html")


def _pasta(pid):
    p = projeto_dados.pasta(pid)
    return p / "gnss" if p and (p / "projeto.json").is_file() else None


def _ler(pasta):
    d = projeto_dados._ler_json(pasta / "gnss.json", None)
    return d if isinstance(d, dict) and isinstance(d.get("sessoes"), list) else {"versao": 1, "sessoes": []}


def _gravar(pasta, d):
    projeto_dados._gravar_json(pasta / "gnss.json", d)


def _sessao(d, sid):
    return next((s for s in d["sessoes"] if s.get("id") == sid), None)


def _com_proximas(s, d=None):
    c = s.get("cabecalho") or {}
    out = dict(s, proximas=gnss_estacoes.proximas(c.get("lat"), c.get("lon"), n=8))
    try:
        if s.get("papel") == "rover":
            base = _sessao(d, s.get("base_id")) if d else None
            out["ponto"] = gnss_rover.coordenadas(s, base) if base else None
        else:
            out["coord_base_rovers"] = gnss_rover.coordenada_base(s)
            if s.get("fixa"):
                out["fixa_dif"] = gnss_rover.conferir_fixa(s)
        _com_altitudes(out, (d or {}).get("geoide"))
    except Exception:  # noqa: BLE001 — uma coordenada estragada não pode impedir a página de abrir
        pass
    return out


def _com_altitude(x, modelo):
    """Cópia do resultado (base, PPP ou rover) com `altitude` {H, sigma, n, modelo, datum} ou None; não se grava."""
    if not isinstance(x, dict) or x.get("lat") is None or x.get("h") is None:
        return x
    s = x.get("sigma_enu")
    return dict(x, altitude=geoide.altitudes([(x["lat"], x["lon"], x["h"], s[2] if s else None)], modelo)[0])


def _com_altitudes(s, modelo):
    for k in ("base", "ppp", "ponto"):
        if s.get(k):
            s[k] = _com_altitude(s[k], modelo)
    return s


def estado(q):
    pasta = _pasta(q.get("projeto"))
    if pasta is None:
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    d = _ler(pasta)
    return 200, {"sessoes": [_com_proximas(s, d) for s in d["sessoes"]], **_rtk_e_pontos(pasta, d),
                 "rede": _rede_pagina(d), "sistemas": _sistemas(pasta, d), "ferramentas": gnss_preparar.ferramentas()}


# ---------------------------------------------------------------- fase 4: RTK e saídas
def _epsg_projeto(pasta):
    return (projeto_dados._ler_json(pasta.parent / "projeto.json", {}) or {}).get("epsg")


def _rtk_e_pontos(pasta, d):
    """Os levantamentos RTK com a translação calculada e a lista dos pontos finais (para a página)."""
    epsg = _epsg_projeto(pasta)
    rtk, pontos = [], []
    try:
        rtk = [gnss_rtk.calcular(x, d["sessoes"], epsg) for x in d.get("rtk", [])]
        pontos = gnss_saidas.pontos(d, epsg)
    except Exception:  # noqa: BLE001 — um levantamento estragado não pode impedir a página de abrir
        pass
    return {"rtk": rtk, "pontos": pontos, "altitudes": {"modelo": d.get("geoide") or "auto", "cota": d.get("cota_saida") or "h"}}


def alterar_altitudes(pedido):
    """{projeto, modelo: "auto" | "hgeoHNOR2020", cota: "h" | "H"}: o geoide do Brasil e o Z do TXT e dos pontos."""
    pasta = _pasta(pedido.get("projeto"))
    if pasta is None:
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    d = _ler(pasta)
    for chave, campo, validos in (("modelo", "geoide", ("auto",) + geoide.MODELOS_BRASIL), ("cota", "cota_saida", ("h", "H"))):
        if chave in pedido:
            if pedido[chave] not in validos:
                return 400, {"erro": idioma.t("Opção inválida: {opcao}.", opcao=chave)}
            d[campo] = pedido[chave]
    _gravar(pasta, d)
    return 200, {"sessoes": [_com_proximas(s, d) for s in d["sessoes"]], **_rtk_e_pontos(pasta, d)}


def _escolher_csv_rtk():
    from voos import TRAVA_DIALOGO_VOOS
    if not TRAVA_DIALOGO_VOOS.acquire(blocking=False):
        return None, idioma.t("A janela de escolha já está aberta (veja a barra de tarefas).")
    try:
        import tkinter as tk
        from tkinter import filedialog
        raiz = tk.Tk()
        raiz.withdraw()
        raiz.attributes("-topmost", True)
        caminhos = filedialog.askopenfilenames(parent=raiz, title=idioma.t("Pontos RTK (CSV da coletora)"),
                                               filetypes=[(idioma.t("CSV ou TXT"), "*.csv *.txt"), (idioma.t("Todos"), "*.*")])
        raiz.destroy()
    finally:
        TRAVA_DIALOGO_VOOS.release()
    return list(caminhos or []), None


def rtk_importar(pedido):
    pasta = _pasta(pedido.get("projeto"))
    if pasta is None:
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    caminhos = pedido.get("caminhos") or ([pedido["caminho"]] if pedido.get("caminho") else None)
    if not caminhos:
        caminhos, erro = _escolher_csv_rtk()
        if erro:
            return 409, {"erro": erro}
        if not caminhos:
            return 200, {"cancelado": True}
    d = _ler(pasta)
    novos, avisos = [], []
    for c in caminhos:
        f = Path(c)
        if not f.is_file():
            avisos.append(idioma.t("Não encontrei o ficheiro {nome}.", nome=f.name))
            continue
        lev, av = gnss_rtk.importar(f.read_bytes(), f.name, d["sessoes"], uuid.uuid4().hex[:10])
        avisos += [f"{f.name}: {a}" for a in av]
        if lev:
            copia = _nome_livre(pasta / "rtk", f.name)          # o ficheiro tal como veio
            copia.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(f, copia)
            lev["ficheiro"] = f"rtk/{copia.name}"
            d.setdefault("rtk", []).append(lev)
            novos.append(lev["id"])
    if not novos:
        return 400, {"erro": idioma.t("Não encontrei pontos RTK nesses ficheiros."), "avisos": avisos}
    _gravar(pasta, d)
    return 200, {"importados": novos, "avisos": avisos, **_rtk_e_pontos(pasta, d)}


def rtk_alterar(pedido):
    """Muda a base ligada a um grupo ({id, grupo, base_id: id ou null}) ou a base do RTK escrita à mão
    ({id, grupo, base_rtk: {e, n, h}})."""
    pasta = _pasta(pedido.get("projeto"))
    if pasta is None:
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    d = _ler(pasta)
    lev = next((x for x in d.get("rtk", []) if x.get("id") == pedido.get("id")), None)
    if lev is None:
        return 404, {"erro": idioma.t("Levantamento RTK não encontrado.")}
    try:
        g = lev["grupos"][int(pedido.get("grupo", 0))]
    except (IndexError, TypeError, ValueError):
        return 400, {"erro": idioma.t("Grupo inválido.")}
    if "base_id" in pedido:
        bid = pedido["base_id"] or None
        if bid and (_sessao(d, bid) is None or _sessao(d, bid).get("papel") == "rover"):
            return 400, {"erro": idioma.t("Essa sessão não é uma base.")}
        g["base_id"], g["ligacao"] = bid, "manual"
    if "base_rtk" in pedido:
        b = pedido["base_rtk"]
        if b is None:
            g["base_rtk"] = None
        else:
            try:
                e, n, h = (float(str(b[k]).replace(",", ".")) for k in ("e", "n", "h"))
            except (KeyError, TypeError, ValueError):
                return 400, {"erro": idioma.t("Escreva E, N e h da base do RTK.")}
            g["base_rtk"] = {"id": None, "lat": None, "lon": None, "h": h, "h_arp": None, "e": e, "n": n, "manual": True}
    _gravar(pasta, d)
    return 200, _rtk_e_pontos(pasta, d)


def rtk_apagar(pedido):
    pasta = _pasta(pedido.get("projeto"))
    if pasta is None:
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    d = _ler(pasta)
    antes = len(d.get("rtk", []))
    d["rtk"] = [x for x in d.get("rtk", []) if x.get("id") != pedido.get("id")]
    if len(d["rtk"]) == antes:
        return 404, {"erro": idioma.t("Levantamento RTK não encontrado.")}
    _gravar(pasta, d)
    return 200, _rtk_e_pontos(pasta, d)


def rtk_relatorio(pedido):
    pasta = _pasta(pedido.get("projeto"))
    if pasta is None:
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    d = _ler(pasta)
    lev = next((x for x in d.get("rtk", []) if x.get("id") == pedido.get("id")), None)
    if lev is None:
        return 404, {"erro": idioma.t("Levantamento RTK não encontrado.")}
    proj = projeto_dados._ler_json(pasta.parent / "projeto.json", {}) or {}
    destino = pasta / "relatorios" / f"rtk_{lev['id']}.html"
    destino.parent.mkdir(parents=True, exist_ok=True)
    destino.write_text(gnss_relatorio.html_rtk(gnss_rtk.calcular(lev, d["sessoes"], proj.get("epsg")),
                                               proj.get("nome") or pedido.get("projeto")), "utf-8")
    if pedido.get("abrir", True):
        import os
        os.startfile(str(destino))
    return 200, {"ok": True, "ficheiro": str(destino)}


def saidas(pedido):
    """{projeto, acao: "csv" | "txt" | "pontos" | "sigef", abrir}."""
    pasta = _pasta(pedido.get("projeto"))
    if pasta is None:
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    d = _ler(pasta)
    lista = gnss_saidas.pontos(d, _epsg_projeto(pasta))
    if not lista:
        return 400, {"erro": idioma.t("Ainda não há pontos GNSS: processe uma base, os rovers ou importe RTK.")}
    acao, cota = pedido.get("acao"), d.get("cota_saida") or "h"
    if cota == "H" and acao in ("txt", "pontos"):
        sem = gnss_saidas.sem_altitude(lista)
        if sem:                                  # não se misturam alturas elipsoidais com altitudes
            return 400, {"erro": idioma.t("Sem altitude do geoide (fora da área do modelo ou grelha por preparar): {lista}. "
                                          "Escolha a altura elipsoidal ou tire esses pontos.",
                                          lista=", ".join(sem[:10]) + (" …" if len(sem) > 10 else ""))}
    if acao in ("csv", "txt"):
        destino = pasta / "saidas" / f"pontos_gnss.{acao}"
        destino.parent.mkdir(parents=True, exist_ok=True)
        destino.write_text(gnss_saidas.texto(lista, acao, cota), "utf-8", newline="\n")
        if pedido.get("abrir"):
            import subprocess
            subprocess.Popen(["explorer", "/select," + str(destino.resolve())])
        return 200, {"ficheiro": str(destino), "n": len(lista)}
    if acao == "pontos":
        return gnss_saidas.enviar_pontos(pedido.get("projeto"), lista, cota)
    if acao == "sigef":
        return gnss_saidas.enviar_sigef(pasta.parent, lista)
    return 400, {"erro": idioma.t("Saída desconhecida.")}


def _nome_livre(pasta, nome):
    destino = pasta / nome
    i = 2
    while destino.exists():
        base, ponto, ext = nome.partition(".")
        destino = pasta / f"{base} ({i}){ponto}{ext}"
        i += 1
    return destino


def _escolher_rinex():
    """Janela do Windows para escolher um ou vários RINEX. Devolve (lista, erro)."""
    from voos import TRAVA_DIALOGO_VOOS
    if not TRAVA_DIALOGO_VOOS.acquire(blocking=False):
        return None, idioma.t("A janela de escolha já está aberta (veja a barra de tarefas).")
    try:
        import tkinter as tk
        from tkinter import filedialog
        raiz = tk.Tk()
        raiz.withdraw()
        raiz.attributes("-topmost", True)
        caminhos = filedialog.askopenfilenames(parent=raiz, title=idioma.t("RINEX de observações"),
                                               filetypes=[(idioma.t("RINEX de observações"), TIPOS_RINEX[0][1]),
                                                          (idioma.t("Todos"), "*.*")])
        raiz.destroy()
    finally:
        TRAVA_DIALOGO_VOOS.release()
    return list(caminhos or []), None


def _importar_um(pasta, d, origem):
    """Copia um RINEX para brutos/ e cria a sessão (rover se cabe na janela de uma base). Erro: ValueError."""
    if not origem.is_file():
        raise ValueError(idioma.t("Ficheiro não encontrado: {origem}", origem=origem))
    try:
        cab = gnss_rinex.ler_cabecalho(origem)
    except Exception as e:  # noqa: BLE001 — RINEX estragado, zip sem observações, …
        raise ValueError(idioma.t("Não foi possível ler o RINEX: {erro}", erro=e)) from None
    brutos = pasta / "brutos"
    brutos.mkdir(parents=True, exist_ok=True)
    destino = _nome_livre(brutos, origem.name)
    shutil.copy2(origem, destino)
    base_id = gnss_rover.sugerir_base(cab, d["sessoes"])
    nome = cab.get("marcador") or origem.stem
    if any(x.get("nome") == nome for x in d["sessoes"]):        # os rovers trazem muitas vezes o marcador da base
        nome = origem.stem
    prox = [] if base_id else gnss_estacoes.proximas(cab.get("lat"), cab.get("lon"), n=N_SUGERIDAS)
    s = {"id": uuid.uuid4().hex[:10], "nome": nome, "ficheiro": f"brutos/{destino.name}",
         "original": str(origem), "importado": datetime.now().replace(microsecond=0).isoformat(),
         "cabecalho": cab, "altura_antena": cab.get("altura_antena"),
         "estacoes": [{"rede": e["rede"], "codigo": e["codigo"]} for e in prox], "descargas": []}
    if base_id:
        s.update(papel="rover", base_id=base_id)
    d["sessoes"].append(s)
    return s


def importar(pedido):
    pid = pedido.get("projeto")
    pasta = _pasta(pid)
    if pasta is None:
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    caminhos = pedido.get("caminhos") or ([pedido["caminho"]] if pedido.get("caminho") else None)
    if not caminhos:
        caminhos, erro = _escolher_rinex()
        if erro:
            return 409, {"erro": erro}
        if not caminhos:
            return 200, {"cancelado": True}
    d = _ler(pasta)
    novas, erros = [], []
    for c in sorted(str(x) for x in caminhos):          # por ordem: a base (se vier junto) costuma ser a primeira
        try:
            novas.append(_importar_um(pasta, d, Path(c)))
        except ValueError as e:
            erros.append(f"{Path(c).name}: {e}")
    if not novas:
        return 400, {"erro": "; ".join(erros)}
    # uma base importada no mesmo lote que os seus rovers: volta-se a sugerir a base dos que ficaram como base
    for s in novas:
        if s.get("papel") != "rover":
            outras = [x for x in d["sessoes"] if x is not s]
            b = gnss_rover.sugerir_base(s["cabecalho"], outras)
            if b:
                s.update(papel="rover", base_id=b, estacoes=[])
    _gravar(pasta, d)
    return 200, {"sessao": _com_proximas(novas[-1], d), "sessoes": [_com_proximas(x, d) for x in novas],
                 "erros": erros}


def alterar(pedido):
    pasta = _pasta(pedido.get("projeto"))
    if pasta is None:
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    d = _ler(pasta)
    s = _sessao(d, pedido.get("id"))
    if s is None:
        return 404, {"erro": idioma.t("Sessão não encontrada.")}
    if isinstance(pedido.get("nome"), str) and pedido["nome"].strip():
        s["nome"] = pedido["nome"].strip()
    if "altura_antena" in pedido:
        try:
            s["altura_antena"] = None if pedido["altura_antena"] in (None, "") else float(pedido["altura_antena"])
        except (TypeError, ValueError):
            return 400, {"erro": idioma.t("Altura da antena inválida.")}
    if "antes" in pedido:
        a = pedido["antes"]
        if a is None:
            s.pop("antes", None)
        else:
            try:
                s["antes"] = {k: float(a[k]) for k in ("e", "n", "h")}
            except (TypeError, ValueError, KeyError):
                return 400, {"erro": idioma.t("Posição usada no campo inválida (E, N e h em metros).")}
    if "opcoes" in pedido:
        try:
            s["opcoes"] = (gnss_opcoes.normalizar(pedido["opcoes"], s.get("opcoes")) if pedido["opcoes"] is not None
                           else dict(gnss_opcoes.PADRAO))
        except ValueError as e:
            return 400, {"erro": str(e)}
    if "ibge" in pedido:
        a = pedido["ibge"]
        if a is None:
            s.pop("ibge", None)
        else:
            try:
                s["ibge"] = {k: float(a[k]) for k in ("e", "n", "h")}
            except (TypeError, ValueError, KeyError):
                return 400, {"erro": idioma.t("Resultado do IBGE-PPP inválido (E, N e h em metros).")}
    if "fixa" in pedido:
        a = pedido["fixa"]
        if a is None:
            s.pop("fixa", None)
            if s.get("coord_rovers") == "fixa":
                s["coord_rovers"] = "auto"
        else:
            try:
                e_, n_, z_ = (float(a[k]) for k in ("e", "n", "z"))
                if not all(math.isfinite(v) for v in (e_, n_, z_)):
                    raise ValueError
            except (TypeError, ValueError, KeyError):
                return 400, {"erro": idioma.t("Coordenada conhecida inválida (E, N e altura em metros).")}
            try:
                s["fixa"] = gnss_rover.fixa(s, e_, n_, z_, "H" if a.get("cota") == "H" else "h", str(a.get("nota") or "").strip()[:200],
                                            _epsg_projeto(pasta), d.get("geoide"))
            except ValueError as e:
                return 400, {"erro": str(e)}
            s["coord_rovers"] = "fixa"
        gnss_rede.fixa_mudou(d["sessoes"])
    if isinstance(pedido.get("estacoes"), list):
        s["estacoes"] = [{"rede": str(e.get("rede")), "codigo": str(e.get("codigo")).upper()}
                         for e in pedido["estacoes"] if isinstance(e, dict) and e.get("rede") in ("RBMC", "ReNEP")]
    if "papel" in pedido:
        if pedido["papel"] not in ("base", "rover"):
            return 400, {"erro": idioma.t("Papel inválido (base ou rover).")}
        if pedido["papel"] == "rover":
            bid = pedido.get("base_id", s.get("base_id"))
            if not bid:
                bid = gnss_rover.sugerir_base(s.get("cabecalho") or {}, [x for x in d["sessoes"] if x is not s])
            if not bid:
                bid = next((x["id"] for x in d["sessoes"] if x is not s and x.get("papel") != "rover"), None)
            if not bid:
                return 400, {"erro": idioma.t("Não há nenhuma sessão de base para este rover.")}
            if any(x.get("papel") == "rover" and x.get("base_id") == s["id"] for x in d["sessoes"]):
                return 400, {"erro": idioma.t("Esta sessão é a base de outros rovers: mude-os primeiro.")}
            s["papel"], s["base_id"] = "rover", bid
        else:
            s.pop("papel", None)
            s.pop("base_id", None)
            s.pop("rover", None)
    if "base_id" in pedido and "papel" not in pedido and s.get("papel") == "rover":
        b = _sessao(d, pedido["base_id"])
        if b is None or b is s or b.get("papel") == "rover":
            return 400, {"erro": idioma.t("Escolha a sessão da base deste rover.")}
        s["base_id"] = b["id"]
    if "coord_rovers" in pedido:
        if pedido["coord_rovers"] not in gnss_rover.FONTES:
            return 400, {"erro": idioma.t("Opção inválida: {opcao}.", opcao="coord_rovers")}
        s["coord_rovers"] = pedido["coord_rovers"]
    _gravar(pasta, d)
    return 200, {"sessao": _com_proximas(s, d)}


def descarregar(pedido):
    pasta = _pasta(pedido.get("projeto"))
    if pasta is None:
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    d = _ler(pasta)
    s = _sessao(d, pedido.get("id"))
    if s is None:
        return 404, {"erro": idioma.t("Sessão não encontrada.")}
    c = s.get("cabecalho") or {}
    if not c.get("inicio") or not c.get("fim"):
        return 400, {"erro": idioma.t("A sessão não tem início e fim (RINEX Hatanaka sem o crx2rnx?).")}
    a, b = datetime.fromisoformat(c["inicio"]), datetime.fromisoformat(c["fim"])
    itens = []
    for e in s.get("estacoes", []):
        itens += gnss_descargas.ficheiros_estacao(e["rede"], e["codigo"], a, b)
    itens += gnss_descargas.ficheiros_efemerides(a, b)
    itens.append(gnss_descargas.ficheiro_antex())
    s["descargas"] = gnss_descargas.descarregar(itens)
    _gravar(pasta, d)
    return 200, {"descargas": s["descargas"], "sessao": _com_proximas(s, d)}


def apagar(pedido):
    pasta = _pasta(pedido.get("projeto"))
    if pasta is None:
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    d = _ler(pasta)
    s = _sessao(d, pedido.get("id"))
    if s is None:
        return 404, {"erro": idioma.t("Sessão não encontrada.")}
    bruto = (pasta / s.get("ficheiro", "")).resolve()
    if bruto.is_file() and (pasta / "brutos").resolve() in bruto.parents:
        bruto.unlink()
    (pasta / "satelites" / f"{s['id']}.json").unlink(missing_ok=True)
    d["sessoes"] = [x for x in d["sessoes"] if x is not s]
    _gravar(pasta, d)
    return 200, {"ok": True}


def satelites(pedido):
    """O mapa satélites × tempo da sessão (gnss_satelites.py), para o gráfico com cortes."""
    pasta = _pasta(pedido.get("projeto"))
    if pasta is None:
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    s = _sessao(_ler(pasta), pedido.get("id"))
    if s is None:
        return 404, {"erro": idioma.t("Sessão não encontrada.")}
    try:
        with tempfile.TemporaryDirectory(prefix="vertice_sat_") as tmp:
            return 200, {"mapa": gnss_satelites.do_ficheiro(s, pasta, Path(tmp))}
    except ValueError as e:
        return 400, {"erro": str(e)}


def _para_verificar(s, d):
    """Um rover verifica-se com as efemérides da sua base (não tem descargas próprias)."""
    base = _sessao(d, s.get("base_id")) if s.get("papel") == "rover" else None
    return dict(s, descargas=base.get("descargas") or []) if base else s


def _verificar_se_falta(s, pasta, d=None):
    """Verifica a sessão antes de calcular, se ainda não foi; uma falha aqui não impede o cálculo."""
    if s.get("verificacao"):
        return
    try:
        s["verificacao"] = gnss_verificar.verificar(_para_verificar(s, d) if d else s, pasta,
                                                    abrir_url=gnss_ppp.ABRIR_URL)
    except Exception:  # noqa: BLE001 — sem efemérides, sem RTKLIB, …: segue sem verificação
        pass


def verificar(pedido):
    pasta = _pasta(pedido.get("projeto"))
    if pasta is None:
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    d = _ler(pasta)
    s = _sessao(d, pedido.get("id"))
    if s is None:
        return 404, {"erro": idioma.t("Sessão não encontrada.")}
    try:
        s["verificacao"] = gnss_verificar.verificar(_para_verificar(s, d), pasta, abrir_url=gnss_ppp.ABRIR_URL)
    except ValueError as e:
        return 400, {"erro": str(e)}
    _gravar(pasta, d)
    return 200, {"sessao": _com_proximas(s, d)}


def processar(pedido):
    pid = pedido.get("projeto")
    pasta = _pasta(pid)
    if pasta is None:
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    d = _ler(pasta)
    s = _sessao(d, pedido.get("id"))
    if s is None:
        return 404, {"erro": idioma.t("Sessão não encontrada.")}
    if s.get("papel") == "rover":
        return 400, {"erro": idioma.t("Esta sessão é um rover: calcula-se contra a base (Processar o rover).")}
    proj = projeto_dados._ler_json(pasta.parent / "projeto.json", {}) or {}
    _verificar_se_falta(s, pasta)
    try:
        s["base"] = gnss_base.processar(s, pasta, proj.get("epsg"))
    except ValueError as e:
        _gravar(pasta, d)                         # fica a verificação, para a página a mostrar
        return 400, {"erro": str(e), "sessao": _com_proximas(s, d)}
    if isinstance(s.get("ppp"), dict):            # PPP feito antes: a comparação passa a ter a triangulação nova
        s["ppp"]["comparacao"] = gnss_ppp.comparar(s["base"], s["ppp"])
    _gravar(pasta, d)
    return 200, {"sessao": _com_proximas(s, d)}


def ppp(pedido):
    pasta = _pasta(pedido.get("projeto"))
    if pasta is None:
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    d = _ler(pasta)
    s = _sessao(d, pedido.get("id"))
    if s is None:
        return 404, {"erro": idioma.t("Sessão não encontrada.")}
    proj = projeto_dados._ler_json(pasta.parent / "projeto.json", {}) or {}
    c = s.get("cabecalho") or {}
    try:                                          # só verifica (e descarrega efemérides) onde o PPP se pode fazer
        if c.get("lat") is not None and gnss_referenciais.regiao(c["lat"], c["lon"]):
            _verificar_se_falta(s, pasta)
    except ValueError:
        pass
    try:
        s["ppp"] = gnss_ppp.processar(s, pasta, proj.get("epsg"))
    except ValueError as e:
        _gravar(pasta, d)
        return 400, {"erro": str(e), "sessao": _com_proximas(s, d)}
    _gravar(pasta, d)
    return 200, {"sessao": _com_proximas(s, d)}


def _efemerides_da_fixa(base):
    """Uma base com a coordenada conhecida não precisa de estações: as efemérides para os seus vetores vêm sozinhas."""
    if not base or not (base.get("fixa") or {}).get("xyz"):
        return
    desc = base.get("descargas") or []
    if any(x.get("tipo") == "efemerides" and x.get("estado") == "ok" for x in desc):
        return
    t = gnss_rover._tempos(base)
    if t:
        novas = gnss_descargas.descarregar(gnss_descargas.ficheiros_efemerides(*t) + [gnss_descargas.ficheiro_antex()])
        base["descargas"] = [x for x in desc if x.get("tipo") == "estacao"] + novas


def rover(pedido):
    """Um rover ({id}) ou todos os rovers de uma base ({base_id}). Um rover que falha não para os outros."""
    pasta = _pasta(pedido.get("projeto"))
    if pasta is None:
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    d = _ler(pasta)
    if pedido.get("base_id"):
        lista = [x for x in d["sessoes"] if x.get("papel") == "rover" and x.get("base_id") == pedido["base_id"]]
        if not lista:
            return 400, {"erro": idioma.t("Esta base não tem rovers.")}
    else:
        s = _sessao(d, pedido.get("id"))
        if s is None:
            return 404, {"erro": idioma.t("Sessão não encontrada.")}
        if s.get("papel") != "rover":
            return 400, {"erro": idioma.t("Esta sessão não é um rover.")}
        lista = [s]
    erros = []
    for s in lista:
        base = _sessao(d, s.get("base_id"))
        _efemerides_da_fixa(base)
        if base:
            _verificar_se_falta(s, pasta, d)
        try:
            s["rover"] = gnss_rover.processar(s, base, pasta)
            s.pop("rover_erro", None)
        except ValueError as e:
            s["rover_erro"] = str(e)
            erros.append(f"{s.get('nome')}: {e}")
    _gravar(pasta, d)
    if len(lista) == 1 and erros:
        return 400, {"erro": lista[0]["rover_erro"], "sessao": _com_proximas(lista[0], d)}
    return 200, {"sessoes": [_com_proximas(x, d) for x in lista], "sessao": _com_proximas(lista[-1], d), "erros": erros}


def finais(pedido):
    """{projeto} → {ids}: as sessões com PPP de órbitas rápidas cujas finais já saíram (pergunta ao servidor)."""
    pasta = _pasta(pedido.get("projeto"))
    if pasta is None:
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    return 200, {"ids": [s["id"] for s in _ler(pasta)["sessoes"]
                         if isinstance(s.get("ppp"), dict) and gnss_descargas.finais_sairam(s["ppp"].get("produtos"))]}


def ibge_ppp(pedido):
    """Atalho para comparar com o IBGE-PPP: abre a página do serviço e mostra o RINEX (o envio é do utilizador)."""
    import os
    import subprocess
    pasta = _pasta(pedido.get("projeto"))
    if pasta is None:
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    s = _sessao(_ler(pasta), pedido.get("id"))
    if s is None:
        return 404, {"erro": idioma.t("Sessão não encontrada.")}
    os.startfile(URL_IBGE_PPP)
    subprocess.Popen(["explorer", "/select," + str((pasta / s["ficheiro"]).resolve())])
    return 200, {"ok": True, "url": URL_IBGE_PPP}


def partes(pedido):
    """Controlo por partes do resultado (metodo: base | ppp) → sessao[metodo].partes (gnss_partes)."""
    pasta = _pasta(pedido.get("projeto"))
    if pasta is None:
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    s = _sessao(_ler(pasta), pedido.get("id"))
    if s is None:
        return 404, {"erro": idioma.t("Sessão não encontrada.")}
    metodo = "ppp" if pedido.get("metodo") == "ppp" else "base"
    try:
        r = gnss_partes.calcular(s, pasta, metodo, _epsg_projeto(pasta))
    except ValueError as e:
        return 400, {"erro": str(e)}
    d = _ler(pasta)                               # demora: volta-se a ler, para não apagar o que mudou entretanto
    s2 = _sessao(d, pedido.get("id"))
    if s2 is None or (s2.get(metodo) or {}).get("processada") != s[metodo].get("processada"):
        return 400, {"erro": idioma.t("O resultado mudou durante o cálculo: repita o controlo por partes.")}
    s2[metodo]["partes"] = r
    _gravar(pasta, d)
    return 200, {"sessao": _com_proximas(s2, d)}


def ensaiar_cortes(pedido):
    """{projeto, id}: a triangulação outra vez, com os cortes sugeridos → {ensaio, cortes}. Não grava nada."""
    pasta = _pasta(pedido.get("projeto"))
    if pasta is None:
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    s = _sessao(_ler(pasta), pedido.get("id"))
    if s is None:
        return 404, {"erro": idioma.t("Sessão não encontrada.")}
    sug = (s.get("base") or {}).get("sugestoes")
    if not sug:
        return 400, {"erro": idioma.t("Não há cortes sugeridos para esta base.")}
    o = gnss_opcoes.normalizar({}, s.get("opcoes"))
    if o != gnss_opcoes.normalizar({}, s["base"].get("opcoes_sessao")):
        return 400, {"erro": idioma.t("As opções mudaram desde o último cálculo: processe a base primeiro.")}
    o["cortes"] = list(o.get("cortes") or []) + [{k: c.get(k) for k in ("sat", "inicio", "fim")} for c in sug]
    try:
        novo = gnss_base.processar(dict(s, opcoes=o), pasta, _epsg_projeto(pasta))
    except ValueError as e:
        return 400, {"erro": str(e)}
    return 200, {"ensaio": gnss_sugestoes.comparar(s["base"], novo), "cortes": o["cortes"]}


def _sistemas(pasta, d):
    """{id: [EPSG, referencial]} em que se escreve a coordenada conhecida de cada base."""
    epsg, out = _epsg_projeto(pasta), {}
    for s in d["sessoes"]:
        try:
            out[s["id"]] = list(gnss_rover.sistema(s, epsg))
        except Exception:  # noqa: BLE001 — só informa
            pass
    return out


def _rede_pagina(d):
    try:
        return gnss_rede.para_pagina(d)
    except Exception:  # noqa: BLE001 — uma rede estragada não pode impedir a página de abrir
        return {"bases": [], "pares": [], "reocupacoes": [], "ultima": None, "aceite": False}


def rede(pedido):
    """{projeto, acao: "ajustar" (ids, mesmos) | "aceitar" | "anular" | "relatorio"}. Ajustar só guarda a proposta (`rede` no gnss.json); as
    coordenadas das bases só mudam ao aceitar. Devolve {rede, sessoes}."""
    pasta = _pasta(pedido.get("projeto"))
    if pasta is None:
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    d, acao = _ler(pasta), pedido.get("acao")
    try:
        if acao == "ajustar":
            for s in d["sessoes"]:
                if s.get("id") in (pedido.get("ids") or []):
                    _efemerides_da_fixa(s)
            r = gnss_rede.calcular(d["sessoes"], pedido.get("ids") or [], pasta, pedido.get("mesmos") or [])
            d = _ler(pasta)                 # o cálculo demora: não apagar o que mudou entretanto
            d["rede"] = r
        elif acao == "aceitar":
            if not d.get("rede"):
                return 400, {"erro": idioma.t("Ajuste a rede primeiro.")}
            gnss_rede.aceitar(d["sessoes"], d["rede"])
        elif acao == "anular":
            gnss_rede.anular(d["sessoes"])
        elif acao == "relatorio":
            if not d.get("rede"):
                return 400, {"erro": idioma.t("Ajuste a rede primeiro.")}
            proj = projeto_dados._ler_json(pasta.parent / "projeto.json", {}) or {}
            destino = pasta / "relatorios" / "rede.html"
            destino.parent.mkdir(parents=True, exist_ok=True)
            destino.write_text(gnss_relatorio.html_rede(_rede_pagina(d), proj.get("nome") or pedido.get("projeto"), d["sessoes"]), "utf-8")
            if pedido.get("abrir", True):
                import os
                os.startfile(str(destino))
            return 200, {"ok": True, "ficheiro": str(destino)}
        else:
            return 400, {"erro": idioma.t("Opção inválida: {opcao}.", opcao="acao")}
    except ValueError as e:
        return 400, {"erro": str(e)}
    _gravar(pasta, d)
    return 200, {"rede": _rede_pagina(d), "sessoes": [_com_proximas(s, d) for s in d["sessoes"]], **_rtk_e_pontos(pasta, d)}


def relatorio(pedido):
    pasta = _pasta(pedido.get("projeto"))
    if pasta is None:
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    d = _ler(pasta)
    s = _sessao(d, pedido.get("id"))
    if s is None:
        return 404, {"erro": idioma.t("Sessão não encontrada.")}
    if s.get("papel") == "rover":                 # o relatório de um rover é o da sua base, com os pontos
        s = _sessao(d, s.get("base_id"))
        if s is None:
            return 400, {"erro": idioma.t("Escolha a sessão da base deste rover.")}
    if not s.get("base") and not s.get("ppp") and not s.get("fixa"):
        return 400, {"erro": idioma.t("A base desta sessão ainda não foi processada (nem por triangulação nem por PPP).")}
    proj = projeto_dados._ler_json(pasta.parent / "projeto.json", {}) or {}
    destino = pasta / "relatorios" / f"{s['id']}.html"
    destino.parent.mkdir(parents=True, exist_ok=True)
    rovers = [(x, _com_altitude(gnss_rover.coordenadas(x, s), d.get("geoide"))) for x in d["sessoes"]
              if x.get("papel") == "rover" and x.get("base_id") == s["id"]]
    destino.write_text(gnss_relatorio.html(_com_altitudes(dict(s), d.get("geoide")), proj.get("nome") or pedido.get("projeto"), rovers), "utf-8")
    if pedido.get("abrir", True):
        import os
        os.startfile(str(destino))
    return 200, {"ok": True, "ficheiro": str(destino)}


def tratar_get(caminho, q):
    if caminho == "/api/gnss/estado":
        return estado(q)
    if caminho == "/api/gnss/proximas":
        try:
            lat, lon = float(q.get("lat")), float(q.get("lon"))
        except (TypeError, ValueError):
            return 400, {"erro": idioma.t("lat/lon inválidas.")}
        return 200, {"estacoes": gnss_estacoes.proximas(lat, lon, n=int(q.get("n") or 8))}
    return 404, {"erro": idioma.t("Pedido desconhecido.")}


def tratar_post(caminho, pedido):
    pedido = pedido if isinstance(pedido, dict) else {}
    rotas = {"/api/gnss/importar": importar, "/api/gnss/sessao": alterar, "/api/gnss/descarregar": descarregar,
             "/api/gnss/apagar": apagar, "/api/gnss/processar": processar,
             "/api/gnss/relatorio": relatorio, "/api/gnss/ppp": ppp, "/api/gnss/ibge_ppp": ibge_ppp,
             "/api/gnss/verificar": verificar, "/api/gnss/rover": rover,
             "/api/gnss/rtk/importar": rtk_importar, "/api/gnss/rtk/alterar": rtk_alterar,
             "/api/gnss/rtk/apagar": rtk_apagar, "/api/gnss/rtk/relatorio": rtk_relatorio, "/api/gnss/saidas": saidas,
             "/api/gnss/satelites": satelites, "/api/gnss/partes": partes,
             "/api/gnss/altitudes": alterar_altitudes, "/api/gnss/finais": finais,
             "/api/gnss/ensaiar_cortes": ensaiar_cortes, "/api/gnss/rede": rede,
             "/api/gnss/preparar": lambda _: (200, gnss_preparar.preparar_falta())}
    if caminho in rotas:
        return rotas[caminho](pedido)
    return 404, {"erro": idioma.t("Pedido desconhecido.")}
