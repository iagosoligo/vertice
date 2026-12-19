"""transladar.py — Deslocar (transladar) os pontos e o desenho de um projeto em ΔE, ΔN, ΔH.

Para quando a base muda (por exemplo, depois da correção definitiva da base): ou se escreve o deslocamento, ou se dá um
ponto da base e as coordenadas corrigidas dele (Δ = corrigidas − atuais). Muda, conforme o pedido:
  - os pontos do levantamento (todos ou os de um grupo do Gabinete) — x, y, z;
  - o desenho CAD do Gabinete (obra.json → desenho): linhas, textos, blocos inseridos, cotas e parcelas; o Z só nas
    coordenadas que o têm (≠ 0), para não pôr cota em desenho 2D;
  - o SIGEF (sigef.json): vértices (e, n, h) e servidões (eixo e pontos). Com um grupo, só os vértices ligados aos pontos
    que se moveram. As parcelas certificadas do INCRA não se mexem (são de fora).
Antes faz uma cópia de segurança do projeto (copias.fazer). Desfaz-se com o deslocamento contrário.
Não mexe nas superfícies, nas nuvens nem nas estradas/rotundas/ligações/drenagem/ajustes: avisa se houver.
Rota: POST /api/projeto/transladar {projeto, de, dn, dh, pontos: "todos"|"grupo"|"nenhum", grupo, desenho, sigef,
base?: {num, e, n, h}} → {ok, de, dn, dh, contagem, avisos}.
"""
import json

import projeto_dados
import idioma


def _num(v):
    try:
        return float(str(v).replace(",", "."))
    except (TypeError, ValueError):
        return 0.0


def _xy(q, de, dn, dh):
    """Um ponto [x, y] ou [x, y, z] (lista): devolve o deslocado; o z só se já tiver cota."""
    if not isinstance(q, list) or len(q) < 2 or not all(isinstance(v, (int, float)) for v in q[:2]):
        return q
    r = [round(q[0] + de, 4), round(q[1] + dn, 4)] + q[2:]
    if len(q) > 2 and isinstance(q[2], (int, float)) and q[2] != 0:
        r[2] = round(q[2] + dh, 4)
    return r


def _desenho(d, de, dn, dh):
    n = 0
    for l in d.get("linhas") or []:
        l["pts"] = [_xy(q, de, dn, dh) for q in l.get("pts") or []]; n += 1
    for t in d.get("textos") or []:
        if t.get("pos"):
            t["pos"] = _xy(t["pos"], de, dn, dh); n += 1
    for i in d.get("insercoes") or []:
        if i.get("pos"):
            i["pos"] = _xy(i["pos"], de, dn, dh); n += 1
    for c in d.get("cotas") or []:
        c["pts"] = [_xy(q, de, dn, dh) for q in c.get("pts") or []]; n += 1
        if c.get("seed"):
            c["seed"] = _xy(c["seed"], de, dn, dh)
        if c.get("ilhas"):
            c["ilhas"] = [[_xy(q, de, dn, dh) for q in h] for h in c["ilhas"]]
    cd = d.get("cotasDxf")
    for cx in (cd if isinstance(cd, list) else [cd] if isinstance(cd, dict) else []):   # uma lista (uma entrada por cota)
        cx["linhas"] = [[_xy(q, de, dn, dh) for q in l] for l in cx.get("linhas") or []]
        cx["cheios"] = [[_xy(q, de, dn, dh) for q in f] for f in cx.get("cheios") or []]
        for t in cx.get("textos") or []:
            if t.get("pos"):
                t["pos"] = _xy(t["pos"], de, dn, dh)
    for p in d.get("parcelas") or []:
        if p.get("seed"):
            p["seed"] = _xy(p["seed"], de, dn, dh)
        p["pts"] = [_xy(q, de, dn, dh) for q in p.get("pts") or []]
        p["ilhas"] = [[_xy(q, de, dn, dh) for q in h] for h in p.get("ilhas") or []]
        n += 1
    return n


def _tem_conteudo(v):
    """Uma lista com elementos, ou um dicionário com alguma lista cheia (a drenagem guarda opções mesmo vazia)."""
    if isinstance(v, list):
        return bool(v)
    if isinstance(v, dict):
        return any(isinstance(x, list) and x for x in v.values())
    return False


def transladar(pedido):
    import copias
    import sigef

    pid = str(pedido.get("projeto") or "")
    if not projeto_dados.existe(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    de, dn, dh = _num(pedido.get("de")), _num(pedido.get("dn")), _num(pedido.get("dh"))
    modo_pts = pedido.get("pontos") if pedido.get("pontos") in ("todos", "grupo", "nenhum") else "todos"
    dados = projeto_dados.ler_pontos(pid)
    pts = dados.get("pontos", [])

    base = pedido.get("base")
    if isinstance(base, dict) and str(base.get("num") or "").strip():
        q = next((p for p in pts if str(p.get("num")) == str(base["num"]).strip()), None)
        if not q:
            return 400, {"erro": idioma.t("O ponto {num} não existe no projeto.", num=base['num'])}
        de = _num(base.get("e")) - float(q["x"]) if str(base.get("e") or "").strip() else 0.0
        dn = _num(base.get("n")) - float(q["y"]) if str(base.get("n") or "").strip() else 0.0
        dh = _num(base.get("h")) - float(q.get("z") or 0) if str(base.get("h") or "").strip() else 0.0
    de, dn, dh = round(de, 4), round(dn, 4), round(dh, 4)
    if not (de or dn or dh):
        return 400, {"erro": idioma.t("O deslocamento é zero.")}
    if abs(de) > 1e5 or abs(dn) > 1e5 or abs(dh) > 1e4:
        return 400, {"erro": idioma.t("Deslocamento grande demais (mais de 100 km): confira os valores.")}

    # que pontos
    if modo_pts == "grupo":
        g = next((g for g in sigef._grupos_dos_pontos(pid) if g["id"] == pedido.get("grupo")), None)
        if not g:
            return 400, {"erro": idioma.t("Escolha o grupo de pontos.")}
        mover = set(g["nums"])
    elif modo_pts == "todos":
        mover = {str(p.get("num")) for p in pts}
    else:
        mover = set()

    raiz = projeto_dados.pasta(pid)
    copia = copias.fazer(raiz, f"antes de transladar ΔE {de:+.3f} ΔN {dn:+.3f} ΔH {dh:+.3f}")
    conta, avisos = {"pontos": 0, "desenho": 0, "vertices": 0, "servidoes": 0}, []

    if mover:
        for p in pts:
            if str(p.get("num")) in mover:
                p["x"] = round(float(p["x"]) + de, 4); p["y"] = round(float(p["y"]) + dn, 4)
                if p.get("z") is not None:
                    p["z"] = round(float(p["z"]) + dh, 4)
                conta["pontos"] += 1
        projeto_dados.gravar_pontos(pid, dados)

    obra = projeto_dados.ler_obra(pid)
    if pedido.get("desenho") and isinstance(obra.get("desenho"), dict):
        conta["desenho"] = _desenho(obra["desenho"], de, dn, dh)
        projeto_dados._gravar_json(projeto_dados.arq_obra(pid), obra)

    arq_sig = sigef._arq_sigef(pid)
    if pedido.get("sigef") and arq_sig and arq_sig.is_file():
        sig = json.loads(arq_sig.read_text("utf-8"))
        for v in (sig.get("vertices") or {}).values():
            ligado = v.get("ponto") is not None and str(v.get("ponto")) in {str(p.get("num")) for p in pts}
            if modo_pts == "todos" or (ligado and str(v.get("ponto")) in mover) or (modo_pts == "nenhum"):
                v["e"] = round(float(v["e"]) + de, 4); v["n"] = round(float(v["n"]) + dn, 4)
                if v.get("h") is not None:
                    v["h"] = round(float(v["h"]) + dh, 4)
                conta["vertices"] += 1
        if modo_pts != "grupo":
            for s in sig.get("servidoes") or []:
                s["eixo"] = [[round(q[0] + de, 4), round(q[1] + dn, 4)] + list(q[2:]) for q in s.get("eixo") or []]
                for q in s.get("pontos") or []:
                    q["e"] = round(float(q["e"]) + de, 4); q["n"] = round(float(q["n"]) + dn, 4)
                conta["servidoes"] += 1
        projeto_dados._gravar_json(arq_sig, sig)

    outros = [n for k, n in (("estradas", "estradas"), ("rotundas", "rotundas"), ("ligacoes", "ligações"), ("drenagem", "drenagem"),
                             ("ajustes", "ajustes"), ("perfis", "perfis")) if _tem_conteudo(obra.get(k))]
    if outros:
        avisos.append(idioma.t("Não se deslocaram: {lista}.", lista=", ".join(outros)))
    if any((raiz / "superficies").glob("*.json")) if (raiz / "superficies").is_dir() else False:
        avisos.append(idioma.t("As superfícies não se deslocam: volte a calculá-las a partir dos pontos."))
    return 200, {"ok": True, "de": de, "dn": dn, "dh": dh, "contagem": conta, "avisos": avisos, "copia": copia.get("nome")}


def info(pedido):
    """Para a janela: os grupos de pontos e o que o projeto tem."""
    import sigef

    pid = str(pedido.get("projeto") or "")
    if not projeto_dados.existe(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    d = projeto_dados.ler_obra(pid).get("desenho") or {}
    arq_sig = sigef._arq_sigef(pid)
    pts = projeto_dados.ler_pontos(pid).get("pontos", [])
    ponto = None
    if str(pedido.get("ponto") or "").strip():
        q = next((p for p in pts if str(p.get("num")) == str(pedido["ponto"]).strip()), None)
        if q:
            ponto = {"x": float(q["x"]), "y": float(q["y"]), "z": None if q.get("z") is None else float(q["z"])}
    return 200, {"grupos": [{"id": g["id"], "nome": g["nome"], "n": len(g["nums"])} for g in sigef._grupos_dos_pontos(pid)],
                 "pontos": len(pts), "ponto": ponto,
                 "desenho": len(d.get("linhas") or []) + len(d.get("textos") or []) + len(d.get("insercoes") or []),
                 "sigef": bool(arq_sig and arq_sig.is_file())}


def tratar_post(caminho, pedido):
    if caminho == "/api/projeto/transladar":
        return transladar(pedido)
    if caminho == "/api/projeto/transladar/info":
        return info(pedido)
    return 404, {"erro": idioma.t("Rota desconhecida.")}
