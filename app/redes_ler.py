"""redes_ler.py — Leitores de observações de estação total para o separador Redes.

- ler_fbk: caderneta (field book) do Civil 3D (.fbk): UNITS, SCALE FACTOR, NEZ (conhecidos, ordem N E Z),
  NE SS (aproximadas das estações), STN pt hi, BS, PRISM hp, AD VA pt Hz distância_inclinada zenital.
- CSV/TXT de observações exportado pela estação: separar (adivinha o separador), adivinhar_colunas (cabeçalho ou o
  formato "estação, hi, n.º, ponto, Hz, V, distância, hp") e ler_csv_obs (agrupa por estação).
"""
import re
import unicodedata
import idioma

SIGMAS = {"se": 0.02, "sn": 0.02, "sh": 0.03}
UNIDADES_FBK = {"GRAD": "grados", "GRADS": "grados", "GON": "grados", "DEG": "graus", "DEGREE": "graus",
                "DEGREES": "graus", "DMS": "gms"}


class _CadernetaEmPes(ValueError):
    """A caderneta está em pés: este erro sobe sempre (não é uma linha estranha)."""


def _num(x):
    return float(str(x).strip().replace(",", "."))


def _leitura(ponto, hz, d, z, hp, tipo_d="inclinada"):
    return {"ponto": ponto, "hz": hz, "z": z, "d": d, "tipo_d": tipo_d, "hp": hp, "ligada": True, "papel": "irradiação"}


def _id_livre(estacoes, nome):
    ids = {e["id"] for e in estacoes}
    if nome not in ids:
        return nome
    k = 2
    while f"{nome} ({k})" in ids:
        k += 1
    return f"{nome} ({k})"


def ler_fbk(texto):
    unidade, fator = "grados", "auto"
    pontos, estacoes, estranhas = {}, [], []
    est, hp = None, 0.0
    for bruta in texto.splitlines():
        linha = bruta.strip()
        if not linha or linha.startswith("!"):
            continue
        t = [x for x in linha.split() if x != '""']
        chave = t[0].upper()
        try:
            if chave == "UNITS":
                u = t[1].upper()
                if u in ("FEET", "FOOT", "USFEET", "FT"):
                    raise _CadernetaEmPes(idioma.t("A caderneta está em pés: o Vértice só trabalha em metros."))
                if u in UNIDADES_FBK:
                    unidade = UNIDADES_FBK[u]
                elif u not in ("METER", "METERS", "METRE", "METRES", "METRO", "METROS"):
                    estranhas.append(linha)
            elif chave == "SCALE" and len(t) >= 3 and t[1].upper() == "FACTOR":
                fator = _num(t[2])
            elif chave == "NEZ":
                n, e, h = _num(t[2]), _num(t[3]), _num(t[4])
                pontos[t[1]] = {"nome": t[1], "e": e, "n": n, "h": h, "estado": "ponderado", "origem": "caderneta", **SIGMAS}
            elif chave == "NE":
                k = 2 if t[1].upper() == "SS" else 1
                nome = t[k]
                if nome not in pontos:
                    pontos[nome] = {"nome": nome, "e": _num(t[k + 2]), "n": _num(t[k + 1]),
                                    "h": _num(t[k + 3]) if len(t) > k + 3 else None, "estado": "livre",
                                    "origem": "caderneta (aproximada)", **SIGMAS}
            elif chave == "STN":
                est = {"id": _id_livre(estacoes, t[1]), "ponto": t[1], "hi": _num(t[2]) if len(t) > 2 else 0.0,
                       "leituras": []}
                estacoes.append(est)
            elif chave == "BS":
                pass
            elif chave == "PRISM":
                hp = _num(t[1])
            elif chave == "AD" and len(t) >= 6 and t[1].upper() == "VA" and est is not None:
                est["leituras"].append(_leitura(t[2], _num(t[3]), _num(t[4]), _num(t[5]), hp))
            else:
                estranhas.append(linha)
        except _CadernetaEmPes:
            raise
        except (IndexError, ValueError):
            estranhas.append(linha)
    avisos = []
    if estranhas:
        avisos.append(idioma.t("{n} linha(s) da caderneta não reconhecida(s) (ex.: «{ex}»).", n=len(estranhas), ex=estranhas[0][:60]))
    return {"unidade": unidade, "fator": fator, "pontos": list(pontos.values()), "estacoes": estacoes, "avisos": avisos}


def separar(texto):
    linhas = [l for l in texto.splitlines() if l.strip()]
    amostra = "\n".join(linhas[:20])
    cont = {s: amostra.count(s) for s in (";", "\t")}
    sep = max(cont, key=cont.get) if max(cont.values()) else ","
    return [[c.strip() for c in l.split(sep)] for l in linhas]


def _sem_acentos(s):
    return "".join(c for c in unicodedata.normalize("NFD", s.lower()) if unicodedata.category(c) != "Mn")


NOMES = {"estacao": ("est", "estacao", "estacoes", "stn", "station", "st"),
         "hi": ("hi", "ai", "alt instr", "altura instrumento", "alt. instr.", "ih"),
         "ponto": ("pt", "ponto", "alvo", "visado", "point", "nome"),
         "hz": ("hz", "ah", "dir", "direcao", "angulo horizontal", "ha"),
         "z": ("v", "z", "zen", "zenital", "av", "va", "angulo vertical"),
         "d": ("d", "di", "sd", "dist", "distancia", "dh", "hd"),
         "hp": ("hp", "prisma", "alt prisma", "altura prisma", "hr", "th")}


def _e_numero(x):
    try:
        _num(x)
        return True
    except ValueError:
        return False


def adivinhar_colunas(linhas):
    if not linhas:
        return {}
    cab = linhas[0]
    if not any(_e_numero(c) for c in cab if c):
        col = {}
        for i, c in enumerate(cab):
            nome = re.sub(r"\s+", " ", _sem_acentos(c)).strip(" .:")
            for chave, nomes in NOMES.items():
                if chave not in col and nome in nomes:
                    col[chave] = i
                    break
        return col
    if len([c for c in cab if c]) >= 8:
        return {"estacao": 0, "hi": 1, "ponto": 3, "hz": 4, "z": 5, "d": 6, "hp": 7}
    return {}


def ler_csv_obs(texto, colunas, tipo_d="inclinada"):
    linhas = separar(texto)
    estacoes, avisos, mas = [], [], 0
    est = None
    hz_i = colunas.get("hz")
    if hz_i is None or colunas.get("estacao") is None or colunas.get("ponto") is None:
        raise ValueError(idioma.t("Escolha pelo menos as colunas da estação, do ponto e do Hz."))
    if linhas and (len(linhas[0]) <= hz_i or not _e_numero(linhas[0][hz_i])):
        linhas = linhas[1:]                        # cabeçalho

    def campo(c, chave, obrig=False):
        i = colunas.get(chave)
        if i is None or i >= len(c) or c[i] == "":
            if obrig:
                raise ValueError
            return None
        return _num(c[i])

    for c in linhas:
        try:
            nome_est = c[colunas["estacao"]]
            ponto = c[colunas["ponto"]]
            if not nome_est or not ponto:
                raise ValueError
            hz = campo(c, "hz", True)
            leitura = _leitura(ponto, hz, campo(c, "d"), campo(c, "z"), campo(c, "hp") or 0.0, tipo_d)
        except (IndexError, ValueError):
            mas += 1
            continue
        if est is None or est["ponto"] != nome_est:
            est = {"id": _id_livre(estacoes, nome_est), "ponto": nome_est, "hi": campo(c, "hi") or 0.0, "leituras": []}
            estacoes.append(est)
        est["leituras"].append(leitura)
    if mas:
        avisos.append(idioma.t("{n} linha(s) sem estação, ponto ou Hz válidos foram ignoradas.", n=mas))
    return {"estacoes": estacoes, "avisos": avisos}


# ---------------------------------------------------------------- comparar com outras coordenadas

TOL_PERTO = 0.5        # m: sem nome igual, emparelha com o ponto do ficheiro mais perto a menos disto
LONGE_NOME = 1.0       # m: o mesmo nome mais longe do que isto é outro ponto (outro projeto, outra numeração)


def _partir(texto):
    linhas = [l for l in texto.splitlines() if l.strip()]
    amostra = "\n".join(linhas[:50])
    sep = next((s for s in (";", "\t", ",") if s in amostra), None)
    return [[c.strip() for c in (l.split(sep) if sep else l.split()) if c.strip()] for l in linhas]


def ler_coordenadas(texto):
    """Linhas de coordenadas de um TXT/CSV (separado por ; tabulação , ou espaços; vírgula decimal com ;): nome e
    2 ou 3 números (o 1.º e o 2.º na ordem do ficheiro, a cota se houver); um texto no fim da linha fica como nome
    alternativo (exportação da estação: n.º, E, N, h, nome). Cabeçalhos e linhas com outros números ficam de fora."""
    out = []
    for t in _partir(texto):
        if len(t) < 3:
            continue
        nums = []
        for c in t[1:]:
            if not _e_numero(c):
                break
            nums.append(_num(c))
        resto = t[1 + len(nums):]
        if len(nums) not in (2, 3) or len(resto) > 1 or (resto and _e_numero(resto[0])):
            continue
        out.append({"nomes": [t[0], resto[0] if resto else None], "a": nums[0], "b": nums[1],
                    "h": nums[2] if len(nums) == 3 else None})
    return out


def comparar_coordenadas(ajustados, texto):
    """Compara os pontos ajustados com as coordenadas de um ficheiro: Δ = Vértice − ficheiro. Emparelha pelo nome
    (sem distinguir maiúsculas) e, os que sobram, pelo ponto mais perto a menos de TOL_PERTO. Descobre sozinho se o
    ficheiro tem N antes de E e qual a coluna dos nomes."""
    import math
    linhas = ler_coordenadas(texto)
    if not linhas:
        raise ValueError(idioma.t("O ficheiro não tem linhas de coordenadas (nome, E, N e cota)."))
    nossos = [p for p in ajustados if p.get("e") is not None and p.get("n") is not None]
    chave = lambda s: str(s or "").strip().lower()  # noqa: E731
    por_nome = {chave(p["nome"]): p for p in nossos}

    def perto(e, n):
        return any(math.hypot(p["e"] - e, p["n"] - n) < 1.0 for p in nossos)
    direitas = sum(perto(l["a"], l["b"]) for l in linhas)
    trocadas = sum(perto(l["b"], l["a"]) for l in linhas) > direitas
    col = 1 if (sum(chave(l["nomes"][1]) in por_nome for l in linhas if l["nomes"][1])
                > sum(chave(l["nomes"][0]) in por_nome for l in linhas)) else 0
    pts, vistos = [], set()
    for l in linhas:
        nome = l["nomes"][col] or l["nomes"][0]
        if chave(nome) in vistos:          # repetido (ex.: os σ a seguir às coordenadas num relatório): conta o 1.º
            continue
        vistos.add(chave(nome))
        e, n = (l["b"], l["a"]) if trocadas else (l["a"], l["b"])
        pts.append({"nome": nome, "e": e, "n": n, "h": l["h"]})
    usados, saida, sem_par, longe = set(), [], [], []
    pares = {}
    for p in nossos:
        q = next((i for i, x in enumerate(pts) if chave(x["nome"]) == chave(p["nome"])), None)
        if q is None:
            continue
        d = math.hypot(pts[q]["e"] - p["e"], pts[q]["n"] - p["n"])
        if d > LONGE_NOME:
            longe.append(f"{p['nome']} ({str(round(d, 1)).replace('.', ',')} m)")
            continue
        pares[p["nome"]] = (q, "nome")
        usados.add(q)
    for p in nossos:
        if p["nome"] in pares:
            continue
        livres = [(math.hypot(x["e"] - p["e"], x["n"] - p["n"]), i) for i, x in enumerate(pts) if i not in usados]
        d, i = min(livres) if livres else (None, None)
        if d is not None and d < TOL_PERTO:
            pares[p["nome"]] = (i, "perto")
            usados.add(i)
    for p in nossos:
        if p["nome"] not in pares:
            sem_par.append(p["nome"])
            continue
        i, como = pares[p["nome"]]
        x = pts[i]
        dh = p["h"] - x["h"] if p.get("h") is not None and x["h"] is not None else None
        saida.append({"nome": p["nome"], "estado": p.get("estado"), "outro": x["nome"], "como": como,
                      "de": p["e"] - x["e"], "dn": p["n"] - x["n"], "dh": dh,
                      "dp": math.hypot(p["e"] - x["e"], p["n"] - x["n"])})
    medidos = [x for x in saida if x["estado"] != "fixo"]        # os fixos (Δ = 0 ao dado) baixavam a média
    planos = [x["dp"] for x in medidos]
    cotas = [abs(x["dh"]) for x in medidos if x["dh"] is not None]
    resumo = {"n": len(medidos), "max_plan": max(planos) if planos else None,
              "media_plan": sum(planos) / len(planos) if planos else None,
              "max_h": max(cotas) if cotas else None, "media_h": sum(cotas) / len(cotas) if cotas else None,
              "n_h": len(cotas)}
    avisos = []
    if trocadas:
        avisos.append(idioma.t("O ficheiro tem N antes de E: as colunas foram trocadas para comparar."))
    if longe:
        avisos.append(idioma.t("Com o mesmo nome mas longe, por isso tratados como pontos diferentes (emparelhados pelo mais perto, "
                               "se houver): {lista}.", lista=", ".join(longe)))
    if not saida:
        avisos.append(idioma.t("Nenhum ponto do ficheiro coincide com a rede (nem pelo nome nem a menos de "
                               "{tol} m): confira o sistema de coordenadas.", tol=str(TOL_PERTO) if idioma.num(0.5, 1) == "0.5" else str(TOL_PERTO).replace(".", ",")))
    return {"pontos": saida, "resumo": resumo, "sem_par": sem_par, "ficheiro_sem_par": len(pts) - len(usados),
            "trocadas": trocadas, "avisos": avisos}
