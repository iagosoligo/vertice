"""sigef_servidao.py — SIGEF: caminhos de servidão (opcionais) e o que deles sai.

Cada servidão fica no sigef.json em "servidoes": {id, nome, parcela, eixo [[e, n]], esq, dir (largura de cada lado, m),
prefixo ("E"), pontos [{nome, e, n}]}. O polígono e os pontos (E1, E2, …) calculam-se na página (servidao_geo.js) e
gravam-se já prontos; aqui junta-se a altitude (interpolada nos pontos do levantamento: triângulos, ou o ponto mais
perto fora deles), as geodésicas, os azimutes, as distâncias, a área no SGL e o perímetro — tal como numa parcela, mas
sem códigos do INCRA nem confrontantes.
Rotas: /api/sigef/servidao/tabela (a tabela para a página) e /api/sigef/servidao/pontos (juntar aos pontos do projeto).
"""
import projeto_dados
import idioma
import sigef


def _interpolador(pid):
    """(e, n) → altitude pelos pontos do levantamento (triângulos de Delaunay; fora deles, o ponto mais perto)."""
    import numpy as np
    from scipy.interpolate import LinearNDInterpolator, NearestNDInterpolator

    pts = []
    for q in projeto_dados.ler_pontos(pid).get("pontos", []):
        try:
            z = float(q.get("z"))
            if z != 0:
                pts.append((float(q["x"]), float(q["y"]), z))
        except (KeyError, TypeError, ValueError):
            continue
    if not pts:
        return lambda e, n: None
    a = np.array(pts)
    perto = NearestNDInterpolator(a[:, :2], a[:, 2])
    if len(a) < 3:
        return lambda e, n: float(perto(e, n))
    try:
        lin = LinearNDInterpolator(a[:, :2], a[:, 2])
    except Exception:                                   # pontos todos alinhados
        return lambda e, n: float(perto(e, n))

    def z(e, n):
        v = float(lin(e, n))
        return v if v == v else float(perto(e, n))      # NaN fora dos triângulos
    return z


def servidao_como_parcela(pid, sv, z=None, ct=None):
    """Uma servidão no mesmo formato das parcelas do sigef_saidas.preparar (linhas com geodésicas, azimutes…)."""
    from sigef_saidas import calcular

    pontos = [p for p in sv.get("pontos") or [] if isinstance(p, dict)]
    if len(pontos) < 3:
        raise ValueError(idioma.t("A servidão {nome} ainda não tem polígono.", nome=sv.get('nome') or ''))
    z = z or _interpolador(pid)
    ct = ct or sigef._transformacao(sigef._epsg(pid), 4674)
    geo, sem_h = [], 0
    for p in pontos:
        lon, lat, *_ = ct.TransformPoint(float(p["e"]), float(p["n"]))
        h = z(float(p["e"]), float(p["n"]))
        sem_h += h is None
        geo.append((lat, lon, h if h is not None else 0.0))
    area, perim, lados = calcular(geo)
    linhas = [{"codigo": p.get("nome") or f"E{i + 1}", "lat": g[0], "lon": g[1], "h": g[2], "sem_h": g[2] == 0.0 and sem_h > 0,
               "e": float(p["e"]), "n": float(p["n"]), "tipo": "V", "sig": {}, "metodo": "", "limite": "", "conf": None,
               "az": lado[0], "dist": lado[1]}
              for i, (p, g, lado) in enumerate(zip(pontos, geo, lados))]
    return {"nome": sv.get("nome") or "Servidão de passagem", "numero": "", "area": area, "perimetro": perim,
            "linhas": linhas, "servidao": True, "largura": [sv.get("esq"), sv.get("dir")], "parcela": sv.get("parcela")}


def servidoes(pid, sig=None):
    """Todas as servidões do imóvel, já calculadas (para as saídas)."""
    if sig is None:
        sig = sigef._ler(sigef._arq_sigef(pid), {}) or {}
    lista = [s for s in sig.get("servidoes") or [] if isinstance(s, dict) and len(s.get("pontos") or []) >= 3]
    if not lista:
        return []
    z, ct = _interpolador(pid), sigef._transformacao(sigef._epsg(pid), 4674)
    return [servidao_como_parcela(pid, s, z, ct) for s in lista]


def tabela(pedido):
    pid = str(pedido.get("projeto") or "")
    if not sigef._arq_sigef(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    try:
        p = servidao_como_parcela(pid, pedido.get("servidao") or {})
    except ValueError as e:
        return 400, {"erro": str(e)}
    from sigef_saidas import azimute_memorial, gms_memorial
    n = len(p["linhas"])
    return 200, {"area": p["area"], "perimetro": p["perimetro"],
                 "linhas": [{"de": l["codigo"], "para": p["linhas"][(i + 1) % n]["codigo"], "lat": gms_memorial(l["lat"]),
                             "lon": gms_memorial(l["lon"]), "h": l["h"], "az": azimute_memorial(l["az"]), "dist": l["dist"],
                             "e": l["e"], "n": l["n"]} for i, l in enumerate(p["linhas"])]}


def juntar_pontos(pedido):
    """Os pontos da servidão (com a altitude interpolada) entram nos pontos do projeto (para implantar); os que já lá
    estão com o mesmo nome são substituídos."""
    pid = str(pedido.get("projeto") or "")
    if not sigef._arq_sigef(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    try:
        p = servidao_como_parcela(pid, pedido.get("servidao") or {})
    except ValueError as e:
        return 400, {"erro": str(e)}
    texto = "\n".join(f"{l['codigo']},{l['e']:.4f},{l['n']:.4f},{l['h']:.3f},SERVIDAO" for l in p["linhas"])
    return projeto_dados.importar_csv(pid, {"texto": texto, "nome": f"servidao_{p['nome']}.csv", "formato": "PENZD",
                                            "origem": "Servidão (SIGEF)", "repetidos": "substituir"})


ROTAS = {"/api/sigef/servidao/tabela": tabela, "/api/sigef/servidao/pontos": juntar_pontos}
