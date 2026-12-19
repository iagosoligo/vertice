"""sigef_cartorios.py — SIGEF: pesquisar o CNS de um cartório (Justiça Aberta, CNJ).

A API pública do Justiça Aberta (justicaabertaapi.cnj.jus.br, a mesma da página "Produtividade e localização de
serventias extrajudiciais") não está documentada pelo CNJ e pode mudar sem aviso. A pesquisa dela só olha para o nome
do cartório; por isso baixa-se a lista de uma UF inteira (uma vez: MG demora perto de 1 minuto) e guarda-se em
%APPDATA%\\Vertice\\cartorios\\<UF>.json (renova-se ao fim de 60 dias); a pesquisa por município ou nome é feita aqui.
Um CNS também se confere diretamente (pedido rápido). Só leitura: nada é enviado ao CNJ além da UF ou do CNS.
"""
import json
import idioma
import time
import unicodedata
import urllib.error
import urllib.request
from pathlib import Path

import sigef

API = "https://justicaabertaapi.cnj.jus.br/v1/api/serventias"
PASTA = sigef.PASTA_UTILIZADOR / "cartorios"
VALIDADE_S = 60 * 24 * 3600
UFS = ("AC AL AM AP BA CE DF ES GO MA MG MS MT PA PB PE PI PR RJ RN RO RR RS SC SE SP TO").split()


def _sem_acentos(t):
    return "".join(c for c in unicodedata.normalize("NFD", str(t or "")) if unicodedata.category(c) != "Mn").lower().strip()


def formatar_cns(cns):
    """'047290' → '04.729-0' (como na planilha do SIGEF)."""
    d = "".join(c for c in str(cns or "") if c.isdigit())
    if len(d) != 6:
        return str(cns or "")
    return f"{d[:2]}.{d[2:5]}-{d[5]}"


def _pedir(uf=None, cns=None, por_pagina=5000, timeout=120):
    corpo = json.dumps({"cidade_id": 0, "uf": uf, "cns": cns}).encode("utf-8")
    url = f"{API}?assignments=&page=1&perPage={por_pagina}&search="
    req = urllib.request.Request(url, data=corpo, method="POST",
                                 headers={"Content-Type": "application/json", "Accept": "application/json", "User-Agent": "Vertice"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        if "json" not in (r.headers.get("Content-Type") or ""):
            raise ValueError(idioma.t("O CNJ respondeu sem dados (a API pode ter mudado)."))
        d = json.loads(r.read().decode("utf-8"))
    return d.get("data") or []


def _compacto(x):
    resp = x.get("responsavel") or {}
    return {"cns": formatar_cns(x.get("cns")), "nome": x.get("denominacao_fantasia") or x.get("denominacao_padrao") or "",
            "natureza": x.get("natureza") or x.get("denominacao_padrao") or "", "cidade": x.get("cidade") or "",
            "uf": x.get("uf") or "", "ativo": (x.get("status") or "").lower().startswith("ativ"),
            "responsavel": resp.get("nome") or "", "telefone": x.get("telefone") or "", "email": x.get("email") or ""}


def _lista_uf(uf, renovar=False):
    PASTA.mkdir(parents=True, exist_ok=True)
    arq = PASTA / f"{uf}.json"
    if arq.is_file() and not renovar and time.time() - arq.stat().st_mtime < VALIDADE_S:
        try:
            return json.loads(arq.read_text(encoding="utf-8")), False
        except (OSError, ValueError):
            pass
    vistos, lista = set(), []
    for x in _pedir(uf=uf):
        c = _compacto(x)
        if c["cns"] and c["cns"] not in vistos:
            vistos.add(c["cns"]); lista.append(c)
    if not lista:
        raise ValueError(idioma.t("O CNJ não devolveu cartórios de {uf}.", uf=uf))
    tmp = arq.with_suffix(".tmp")
    tmp.write_text(json.dumps(lista, ensure_ascii=False), encoding="utf-8")
    tmp.replace(arq)
    return lista, True


def pesquisar(pedido):
    """{uf, busca, so_ri, renovar} → {cartorios: [...], baixou, total}. busca: município, nome ou CNS."""
    uf = str(pedido.get("uf") or "").strip().upper()
    busca = _sem_acentos(pedido.get("busca"))
    so_ri = bool(pedido.get("so_ri", True))
    digitos = "".join(c for c in busca if c.isdigit())
    try:
        if len(digitos) == 6 and not uf:                     # um CNS, sem UF: pedido direto
            achados = [_compacto(x) for x in _pedir(cns=digitos, por_pagina=5, timeout=30)]
            return 200, {"cartorios": achados, "baixou": False, "total": len(achados)}
        if uf not in UFS:
            return 400, {"erro": idioma.t("Escolha a UF.")}
        lista, baixou = _lista_uf(uf, bool(pedido.get("renovar")))
    except urllib.error.HTTPError as e:
        return 502, {"erro": idioma.t("O CNJ (Justiça Aberta) respondeu com erro {codigo}. Tente mais tarde ou escreva o CNS à mão.", codigo=e.code)}
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        return 502, {"erro": idioma.t("Não foi possível falar com o CNJ (Justiça Aberta): {motivo}. Precisa de internet.", motivo=getattr(e, 'reason', e))}
    except ValueError as e:
        return 502, {"erro": str(e)}
    res = []
    for c in lista:
        if so_ri and "registro de imoveis" not in _sem_acentos(c["natureza"]):
            continue
        cid, nome = _sem_acentos(c["cidade"]), _sem_acentos(c["nome"])
        if busca and not (busca in cid or busca in nome or (digitos and digitos in c["cns"].replace(".", "").replace("-", ""))):
            continue
        # primeiro os ativos, o município exato e os de Registro de Imóveis
        ordem = (not c["ativo"], cid != busca, "registro de imoveis" not in _sem_acentos(c["natureza"]), cid, nome)
        res.append((ordem, c))
    res.sort(key=lambda t: t[0])
    return 200, {"cartorios": [c for _, c in res[:200]], "baixou": baixou, "total": len(res)}


ROTAS = {"/api/sigef/cartorios": pesquisar}
