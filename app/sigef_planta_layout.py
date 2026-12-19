"""sigef_planta_layout.py — Atualizar um layout da planta do SIGEF sem perder o que se editou na página Layout.

Ao gerar, o layout guarda em origem.base os elementos tal como saíram da planta. Ao atualizar, gera-se outra vez e junta-se
em três vias (base, atual, nova), elemento a elemento:
  - casam-se pela camada, tipo e texto (e ordem); os textos que mudaram (códigos, coordenadas) casam pela ordem;
  - o que se apagou no layout continua apagado; o que se acrescentou no layout (ids que não vêm da planta) fica igual;
  - cada grupo (desenho, tabelas, caixas da coluna…) que se moveu ou escalou leva a planta nova com o mesmo movimento;
  - num elemento mexido à mão, os campos mudados à mão ficam (texto, cor, altura, posição…) e os outros vêm da planta nova.
"""
import copy
import hashlib
import json

GEOM = ("pts", "cx", "cy", "r", "x", "y", "w", "h", "quebra")


def _norm(e):
    """Para comparar: sem id, imagens pelo resumo, números arredondados."""
    def r(v):
        if isinstance(v, float):
            return round(v, 2)
        if isinstance(v, list):
            return [r(x) for x in v]
        return v
    out = {k: r(v) for k, v in e.items() if k != "id"}
    if isinstance(out.get("src"), str) and len(out["src"]) > 64:
        out["src"] = "sha:" + hashlib.sha1(out["src"].encode()).hexdigest()
    return out


def _igual(a, b):
    return json.dumps(_norm(a), sort_keys=True) == json.dumps(_norm(b), sort_keys=True)


def para_base(elementos):
    """O que se guarda em origem.base (as imagens só pelo resumo, para não duplicar o ficheiro)."""
    out = []
    for e in elementos:
        b = copy.deepcopy(e)
        if isinstance(b.get("src"), str) and len(b["src"]) > 64:
            b["src"] = "sha:" + hashlib.sha1(b["src"].encode()).hexdigest()
        out.append(b)
    return out


def _caixa(es):
    xs, ys = [], []
    for e in es:
        if e.get("tipo") == "linha":
            xs += [q[0] for q in e.get("pts") or []]; ys += [q[1] for q in e.get("pts") or []]
        elif e.get("tipo") == "circulo":
            xs += [e["cx"] - e["r"], e["cx"] + e["r"]]; ys += [e["cy"] - e["r"], e["cy"] + e["r"]]
        elif "x" in e and "y" in e:
            xs += [float(e["x"]), float(e["x"]) + float(e.get("w") or 0)]; ys += [float(e["y"]), float(e["y"]) + float(e.get("h") if e.get("tipo") == "imagem" else 0)]
    return (min(xs), min(ys), max(xs), max(ys)) if xs else None


def transformar(e, k, tx, ty):
    """p' = k·p + t (como o mover/escalar do editor: a espessura dos traços não muda)."""
    e = copy.deepcopy(e)
    P = lambda x, y: [round(k * x + tx, 3), round(k * y + ty, 3)]
    t = e.get("tipo")
    if t == "linha":
        e["pts"] = [P(q[0], q[1]) for q in e.get("pts") or []]
    elif t == "circulo":
        e["cx"], e["cy"] = P(e["cx"], e["cy"]); e["r"] = round(e["r"] * k, 3)
    elif "x" in e and "y" in e:
        e["x"], e["y"] = P(float(e["x"]), float(e["y"]))
        for c in ("w", "h", "quebra"):
            if e.get(c):
                e[c] = round(float(e[c]) * k, 3)
    return e


def _movimento(pares):
    """O movimento (k, tx, ty) de um grupo, a partir dos pares (base, atual): o da caixa toda, se explica mais elementos
    do que ficar parado; senão nenhum."""
    cb, ca = _caixa([b for b, _ in pares]), _caixa([a for _, a in pares])
    cand = [(1.0, 0.0, 0.0)]
    if cb and ca:
        lb, la = (cb[2] - cb[0]) + (cb[3] - cb[1]), (ca[2] - ca[0]) + (ca[3] - ca[1])
        k = la / lb if lb > 1e-6 else 1.0
        if abs(k - 1) < 2e-3:
            k = 1.0
        cand.append((k, ca[0] - k * cb[0], ca[1] - k * cb[1]))
    conta = lambda T: sum(1 for b, a in pares if _igual(_so_geom(transformar(b, *T)), _so_geom(a)))
    return max(cand, key=conta)


def _so_geom(e):
    return {k: e.get(k) for k in GEOM if k in e}


def _chaves(elementos):
    """Chave de cada elemento: (camada, tipo, texto, ordem)."""
    vistos, out = {}, []
    for e in elementos:
        c = (e.get("camada"), e.get("tipo"), e.get("texto") or "")
        vistos[c] = vistos.get(c, 0) + 1
        out.append(c + (vistos[c],))
    return out


def juntar(base, atual, nova, geometria_nova=()):
    """A lista de elementos do layout atualizado. base: como saiu a planta da última vez; atual: o layout agora (com as
    edições); nova: a planta gerada agora. geometria_nova: grupos cuja posição à mão não se guarda (quando a escala do
    desenho muda, as posições antigas dos rótulos já não servem; o resto da edição fica). Devolve (elementos, resumo)."""
    ids_base = {e["id"] for e in base}
    por_id = {e["id"]: e for e in atual if e.get("id") in ids_base}
    meus = [e for e in atual if e.get("id") not in ids_base]          # acrescentados no layout

    # casar a nova com a base: 1.º pela chave com texto; 2.º os textos que sobram, pela ordem
    kb, kn = _chaves(base), _chaves(nova)
    mapa_b = {k: b for k, b in zip(kb, base)}
    casado = {}
    for i, k in enumerate(kn):
        if k in mapa_b:
            casado[i] = mapa_b.pop(k)
    sobra_b = {}
    for k, b in mapa_b.items():
        if b.get("tipo") == "texto":
            sobra_b.setdefault((k[0], k[1]), []).append(b)
    for i, e in enumerate(nova):
        if i not in casado and e.get("tipo") == "texto" and sobra_b.get((e.get("camada"), "texto")):
            casado[i] = sobra_b[(e.get("camada"), "texto")].pop(0)

    # movimento de cada grupo da base (os sem grupo valem por si)
    gb = lambda b: b.get("grupo") or "_" + b["id"]
    grupos = {}
    for b in base:
        if b["id"] in por_id:
            grupos.setdefault(gb(b), []).append((b, por_id[b["id"]]))
    mov = {g: _movimento(p) for g, p in grupos.items()}
    # grupo novo → movimento do grupo antigo dos elementos casados
    mov_novo = {}
    for i, b in casado.items():
        g = nova[i].get("grupo")
        if g and g not in mov_novo and gb(b) in mov:
            mov_novo[g] = mov[gb(b)]

    out, n_mantidos, n_apagados = [], 0, 0
    for i, e in enumerate(nova):
        b = casado.get(i)
        if b is None:
            T = mov_novo.get(e.get("grupo"), (1.0, 0.0, 0.0))
            out.append(transformar(e, *T))
            continue
        a = por_id.get(b["id"])
        if a is None:
            n_apagados += 1
            continue
        T = mov.get(gb(b), (1.0, 0.0, 0.0))
        tb, tn = transformar(b, *T), transformar(e, *T)
        if _igual(tb, a):
            out.append(tn)
            continue
        n_mantidos += 1
        r = copy.deepcopy(tn)
        mexidos = [k for k in set(tb) | set(a) if k != "id" and k != "src" and json.dumps(_norm({k: tb.get(k)})) != json.dumps(_norm({k: a.get(k)}))]
        if b.get("grupo") in geometria_nova:
            mexidos = [k for k in mexidos if k not in GEOM or k == "h"]
        elif any(k in GEOM for k in mexidos):                 # a geometria vai junta (não misturar x de um com y de outro)
            mexidos = list(set(mexidos) | {k for k in GEOM if k in a})
        for k in mexidos:
            if k in a:
                r[k] = copy.deepcopy(a[k])
            else:
                r.pop(k, None)
        if a.get("src") and not str(a["src"]).startswith("sha:") and _norm({"src": a["src"]}) != _norm({"src": tb.get("src")}):
            r["src"] = a["src"]                                # imagem trocada à mão
        out.append(r)
    return out, meus, {"mantidos": n_mantidos, "apagados": n_apagados, "acrescentados": len(meus)}
