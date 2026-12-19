"""sigef_gabinete.py — SIGEF → Gabinete: o desenho do imóvel para o CAD do Gabinete, para editar lá.

Devolve o mesmo formato da importação de DXF do CAD (dxf_importar.ler): camadas, linhas (com a altitude dos vértices)
e textos, em coordenadas reais. Camadas, todas com o prefixo SIGEF_ (reenviar substitui só estas):
- SIGEF_<limite>_<nome> (ex.: SIGEF_LA1_CERCA): os lados de cada parcela, um troço por lado;
- SIGEF_VERTICE_M / _P / _V: o símbolo de cada vértice; SIGEF_CODIGOS: os códigos (sem se sobreporem);
- SIGEF_CONFRONTANTES: nome, CPF e matrícula por fora da divisa; SIGEF_MUDANCA_CONF: o tracejado de mudança;
- SIGEF_PARCELAS: nome e área ao centro; SIGEF_SERVIDAO e SIGEF_SERVIDAO_PONTOS: as servidões e os pontos E.
Os textos têm a altura em mm de papel (o CAD do Gabinete escala-os com a escala do desenho).
Rota /api/sigef/para-gabinete {projeto, escala?}.
"""
import math
import idioma

from ezdxf import colors

import sigef

ALT_COD, ALT_CONF, ALT_AREA = 1.5, 2.5, 3.0          # mm de papel


def _cor(aci):
    r, g, b = colors.aci2rgb(abs(int(aci or 7)))
    return "#e6e8ea" if (r, g, b) in ((0, 0, 0), (255, 255, 255)) else f"#{r:02x}{g:02x}{b:02x}"


def desenho(pid, escala=None):
    import sigef_planta
    import sigef_saidas
    import sigef_servidao
    from sigef_saidas import _br

    imovel, parcelas, _ = sigef_saidas.preparar(pid)
    parcelas = sigef_saidas.sem_situacao_atual(parcelas)      # a situação atual está por baixo das partes
    cfg = imovel.get("planta") if isinstance(imovel.get("planta"), dict) else {}
    try:
        esc = int(escala or str(cfg.get("escala") or 0).split(":")[-1] or 0) or 1000
    except ValueError:
        esc = 1000
    s = esc / 1000.0
    camadas, linhas, textos = {}, [], []

    def camada(nome, cor="#e6e8ea", tipo="continua"):
        if nome not in camadas:
            camadas[nome] = {"nome": nome, "cor": cor, "tipo": tipo, "linhas": 0, "textos": 0, "dos_blocos": 0}
        return nome

    def linha(lay, pts, fechada=False):
        linhas.append({"camada": lay, "pts": [[round(x, 4), round(y, 4), round(z, 4)] for x, y, z in pts], "fechada": fechada, "bloco": False})
        camadas[lay]["linhas"] += 1

    def texto(lay, t, x, y, alt_mm, rot=0.0, alinhar="esquerda"):
        textos.append({"camada": lay, "texto": t, "pos": [round(x, 4), round(y, 4), 0.0], "rot": rot, "altura_mm": alt_mm,
                       "altura_m": alt_mm * s, "bloco": False, "alinhar": alinhar})
        camadas[lay]["textos"] += 1

    def circulo(lay, x, y, z, r, n=16):
        linha(lay, [(x + r * math.cos(2 * math.pi * k / n), y + r * math.sin(2 * math.pi * k / n), z) for k in range(n)], True)

    r = 1.1 * s
    curto = cfg.get("rotulo") == "curto"
    servs = sigef_servidao.servidoes(pid)
    k_ = lambda l: (round(l["e"], 3), round(l["n"], 3))
    lados_feitos, verts_feitos = set(), set()        # parcelas vizinhas partilham lados e vértices: uma vez só
    for p in parcelas:
        ls, n = p["linhas"], len(p["linhas"])
        for i, l in enumerate(ls):
            b = ls[(i + 1) % n]
            lado = tuple(sorted((k_(l), k_(b))))
            if lado in lados_feitos:
                continue
            lados_feitos.add(lado)
            aci, tipo, nome = sigef_planta.LIMITES.get(l["limite"], (1, "CONTINUOUS", None))
            lay = camada(f"SIGEF_{l['limite']}_{nome}" if nome else "SIGEF_LIMITE_SEM_TIPO", _cor(aci), "continua" if tipo == "CONTINUOUS" else "tracejada")
            linha(lay, [(l["e"], l["n"], l["h"]), (b["e"], b["n"], b["h"])])
        # vértices e códigos
        novos = [k_(l) not in verts_feitos for l in ls]
        for l, novo in zip(ls, novos):
            if not novo:
                continue
            lay = camada(f"SIGEF_VERTICE_{l['tipo']}", "#ff6b6b" if l["tipo"] == "M" else "#e6e8ea")
            if l["tipo"] == "V":
                linha(lay, [(l["e"], l["n"] + r * 1.2, l["h"]), (l["e"] + r * 1.1, l["n"] - r * 0.7, l["h"]), (l["e"] - r * 1.1, l["n"] - r * 0.7, l["h"])], True)
            else:
                circulo(lay, l["e"], l["n"], l["h"], r)
        nomes = [(sigef_planta._rotulo_curto(l["codigo"]) if curto else l["codigo"]) or "(sem código)" for l in ls]
        rot, _, caixas = sigef_planta.posicionar_rotulos([(l["e"], l["n"]) for l in ls], nomes, ALT_COD * s, r)
        lay_c = camada("SIGEF_CODIGOS")
        for (tx, ty, al, cham), t, novo in zip(rot, nomes, novos):
            if not novo:
                continue
            # o CAD do Gabinete escreve a partir do canto de baixo à esquerda: acerta pelo alinhamento escolhido
            w, h = len(t) * ALT_COD * s * 0.62, ALT_COD * s
            x0 = tx if al == "ML" else tx - w if al == "MR" else tx - w / 2
            y0 = ty - h / 2 if al in ("ML", "MR") else ty if al == "BC" else ty - h
            texto(lay_c, t, x0, y0, ALT_COD)
            if cham:
                linha(lay_c, [(cham[0][0], cham[0][1], 0), (cham[1][0], cham[1][1], 0)])
        # mudança de confrontação e confrontantes
        chave = lambda l: (l["conf"] or {}).get("id") or (l["conf"] or {}).get("descritivo")
        lay_m = camada("SIGEF_MUDANCA_CONF", "#e6e8ea", "tracejada")
        for i in range(n):
            if chave(ls[i]) == chave(ls[i - 1]) or not (ls[i]["conf"] or ls[i - 1]["conf"]):
                continue
            a_, v_, b_ = ls[i - 1], ls[i], ls[(i + 1) % n]
            la = math.hypot(v_["e"] - a_["e"], v_["n"] - a_["n"]) or 1; lb = math.hypot(b_["e"] - v_["e"], b_["n"] - v_["n"]) or 1
            nx = -(v_["n"] - a_["n"]) / la - (b_["n"] - v_["n"]) / lb; ny = (v_["e"] - a_["e"]) / la + (b_["e"] - v_["e"]) / lb
            kk = math.hypot(nx, ny) or 1
            linha(lay_m, [(v_["e"] + nx / kk * 3 * s, v_["n"] + ny / kk * 3 * s, 0), (v_["e"] + nx / kk * 26 * s, v_["n"] + ny / kk * 26 * s, 0)])
        lay_f = camada("SIGEF_CONFRONTANTES", "#9aa3ab")
        ini = next((i for i in range(n) if chave(ls[i]) != chave(ls[i - 1])), 0)
        i = 0
        while i < n:
            c0 = chave(ls[(ini + i) % n]); j = i
            while j < n and chave(ls[(ini + j) % n]) == c0:
                j += 1
            c = ls[(ini + i) % n]["conf"]
            if c:
                m = (i + j - 1) // 2
                a_, b_ = ls[(ini + m) % n], ls[(ini + m + 1) % n]
                mx, my = ((b_["e"], b_["n"]) if (j - i) % 2 == 0 else ((a_["e"] + b_["e"]) / 2, (a_["n"] + b_["n"]) / 2))
                dx, dy = b_["e"] - a_["e"], b_["n"] - a_["n"]; L_ = math.hypot(dx, dy) or 1
                nx, ny = -dy / L_, dx / L_
                partes = [c.get("descritivo") or ""] + ([f"CPF {c['cpf']}"] if c.get("cpf") else []) + ([f"Matrícula {c['matricula']}"] if c.get("matricula") else [])
                hc = ALT_CONF * s; larg = max(len(t) for t in partes) * hc * 0.6; alt = len(partes) * hc * 1.45
                dist = 12 * s
                for _ in range(15):
                    px, py = mx + nx * dist, my + ny * dist
                    bx0 = px if nx > 0.35 else px - larg if nx < -0.35 else px - larg / 2
                    by0 = py - alt / 2 if abs(nx) > 0.35 else py if ny > 0 else py - alt
                    if not any(not (bx0 + larg < o[0] or bx0 > o[2] or by0 + alt < o[1] or by0 > o[3]) for o in caixas):
                        break
                    dist += 2 * s
                texto(lay_f, "\n".join(partes), bx0, by0 + alt - hc, ALT_CONF)
            i = j
        # nome e área ao centro
        lay_a = camada("SIGEF_PARCELAS")
        gx, gy = sum(l["e"] for l in ls) / n, sum(l["n"] for l in ls) / n
        t = f"{p['nome']}\n{_br(p['area'] / 10000, 4)} ha"
        texto(lay_a, t, gx, gy, ALT_AREA, alinhar="centro")
        verts_feitos.update(k_(l) for l in ls)
    # servidões
    for sv in servs:
        lay_s, lay_p = camada("SIGEF_SERVIDAO", "#ff5050"), camada("SIGEF_SERVIDAO_PONTOS", "#ff9a9a")
        anel = [(l["e"], l["n"], l["h"]) for l in sv["linhas"]]
        linha(lay_s, anel, True)
        rot, _, _ = sigef_planta.posicionar_rotulos([(x, y) for x, y, _ in anel], [l["codigo"] for l in sv["linhas"]], ALT_COD * s, r * 0.8)
        for (x, y, z), (tx, ty, al, cham), l in zip(anel, rot, sv["linhas"]):
            circulo(lay_p, x, y, z, r * 0.8)
            w, h = len(l["codigo"]) * ALT_COD * s * 0.62, ALT_COD * s
            texto(lay_p, l["codigo"], tx if al == "ML" else tx - w if al == "MR" else tx - w / 2,
                  ty - h / 2 if al in ("ML", "MR") else ty if al == "BC" else ty - h, ALT_COD)
    xs = [q[0] for l in linhas for q in l["pts"]]; ys = [q[1] for l in linhas for q in l["pts"]]
    return {"ok": True, "camadas": sorted(camadas.values(), key=lambda c: c["nome"]), "linhas": linhas, "textos": textos,
            "extensao": [min(xs), min(ys), max(xs), max(ys)] if xs else None, "ignorados": {}, "pontos": sum(len(l["pts"]) for l in linhas),
            "cortado": False, "versao": "SIGEF", "escala": esc}


def para_gabinete(pedido):
    pid = str(pedido.get("projeto") or "")
    if not sigef._arq_sigef(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    try:
        return 200, desenho(pid, pedido.get("escala"))
    except ValueError as e:
        return 400, {"erro": str(e)}


ROTAS = {"/api/sigef/para-gabinete": para_gabinete}
