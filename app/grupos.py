"""
grupos.py — Grupos de pontos de um projeto (à maneira dos Point Groups do Civil 3D)
==================================================================================
Ficam em projetos\\<id>\\grupos.json:

{"grupos": [
  {"id": "g1", "nome": "Terreno GNSS",
   "incluir": {"codigos": "TN, CRT*", "descricao": "", "numeros": "1-500, 900",
               "origens": ["GNSS"], "fontes": ["csv:gnss.csv"],
               "cota": [null, null], "e": [null, null], "n": [null, null],
               "zona": [[e, n], [e, n], ...],      # polígono (3 ou mais vértices)
               "grupos": ["g2"]},
   "excluir": {"codigos": "", "numeros": "", "origens": [], "grupos": []},
   "mostrar_como": null,          # nome de um código da biblioteca, ou "Geral", ou null
   "estilo_ponto": null,          # estilo de ponto da biblioteca (null = o do código / do "mostrar como")
   "estilo_etiqueta": null,       # estilo de etiqueta (null = o do código; "__nenhuma" = sem etiqueta)
   "camada": null,                # camada no DXF (null = a do código)
   "cor": "#4fc3f7"}              # cor no visualizador
]}

Como se avalia um grupo (é dinâmico: pontos novos entram sozinhos):
  1. Condições de incluir preenchidas: o ponto tem de cumprir TODAS (E).
     Sem nenhuma condição preenchida, nenhum ponto entra por aqui.
  2. Mais os pontos dos grupos incluídos (OU).
  3. Menos os que cumprem QUALQUER condição de excluir, ou estão num grupo excluído.

A ordem da lista é a prioridade: na planta, o primeiro grupo com "mostrar_como" ganha.
"""

from __future__ import annotations

import bisect
import fnmatch
import re

CAMPOS_INCLUIR = ("codigos", "descricao", "numeros", "origens", "fontes", "cota", "e", "n", "zona", "grupos")
CORES = ["#f2c200", "#4fc3f7", "#ff8a65", "#81c784", "#ba68c8", "#e57373", "#4db6ac", "#fff176", "#9575cd", "#f06292"]
CAMPOS_EXCLUIR = ("codigos", "numeros", "origens", "grupos")


# ---------------------------------------------------------------- utilidades
def codigo_de(desc) -> str:
    p = str(desc or "").strip().split()
    return p[0].upper() if p else ""


def lista_padroes(txt) -> list[str]:
    return [t.strip().upper() for t in re.split(r"[,;\s]+", str(txt or "")) if t.strip()]


def interpretar_numeros(txt) -> tuple[list[tuple[float, float]], set[str]]:
    """'1-100, 205, PT3' -> intervalos numéricos e números de texto (exatos)."""
    intervalos, textos = [], set()
    for parte in re.split(r"[,;\s]+", str(txt or "")):
        parte = parte.strip()
        if not parte:
            continue
        m = re.fullmatch(r"(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)", parte)
        if m:
            a, b = float(m.group(1)), float(m.group(2))
            intervalos.append((min(a, b), max(a, b)))
        elif re.fullmatch(r"\d+(?:\.\d+)?", parte):
            intervalos.append((float(parte), float(parte)))
        else:
            textos.add(parte.upper())
    return intervalos, textos


def _num_em(num, intervalos, textos) -> bool:
    s = str(num).strip()
    if s.upper() in textos:
        return True
    try:
        v = float(s)
    except ValueError:
        return False
    return any(a <= v <= b for a, b in intervalos)


def _intervalo(v) -> tuple[float | None, float | None]:
    if not isinstance(v, (list, tuple)) or len(v) != 2:
        return None, None
    out = []
    for x in v:
        try:
            out.append(float(x) if x not in (None, "") else None)
        except (TypeError, ValueError):
            out.append(None)
    return out[0], out[1]


def _zona(v) -> list[tuple[float, float]] | None:
    try:
        pts = [(float(a), float(b)) for a, b in v]
    except (TypeError, ValueError):
        return None
    return pts if len(pts) >= 3 else None


def dentro_poligono(x: float, y: float, pol: list[tuple[float, float]]) -> bool:
    """Teste do raio (par/ímpar)."""
    dentro, j = False, len(pol) - 1
    for i in range(len(pol)):
        xi, yi = pol[i]
        xj, yj = pol[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            dentro = not dentro
        j = i
    return dentro


def _no_intervalo(valor, lim) -> bool:
    a, b = lim
    return (a is None or valor >= a) and (b is None or valor <= b)


# ---------------------------------------------------------------- critérios
class _Criterio:
    """Condições de um lado (incluir ou excluir) já interpretadas, para avaliar depressa."""

    def __init__(self, c: dict | None):
        c = c or {}
        self.codigos = lista_padroes(c.get("codigos"))
        self.descricao = str(c.get("descricao") or "").strip().lower()
        self.num_int, self.num_txt = interpretar_numeros(c.get("numeros"))
        self.tem_numeros = bool(self.num_int or self.num_txt)
        self.origens = {str(o) for o in (c.get("origens") or [])}
        self.fontes = {str(f) for f in (c.get("fontes") or [])}
        self.cota, self.e, self.n = _intervalo(c.get("cota")), _intervalo(c.get("e")), _intervalo(c.get("n"))
        self.grupos = [str(g) for g in (c.get("grupos") or [])]
        self.zona = _zona(c.get("zona")) if c.get("zona") else None

    def condicoes(self):
        """As condições preenchidas, cada uma como função ponto -> bool."""
        out = []
        if self.codigos:
            out.append(lambda p: any(fnmatch.fnmatchcase(codigo_de(p.get("desc")), q) for q in self.codigos))
        if self.descricao:
            out.append(lambda p: self.descricao in str(p.get("desc") or "").lower())
        if self.tem_numeros:
            ini, fim = _intervalos_fundidos(self.num_int)
            out.append(lambda p: _num_em_fundidos(p.get("num"), ini, fim, self.num_txt))
        if self.origens:
            # "" representa "sem origem"
            out.append(lambda p: (p.get("origem") or "") in self.origens)
        if self.fontes:
            out.append(lambda p: (p.get("fonte") or "") in self.fontes)
        if any(v is not None for v in self.cota):
            out.append(lambda p: _no_intervalo(float(p.get("z", 0)), self.cota))
        if any(v is not None for v in self.e):
            out.append(lambda p: _no_intervalo(float(p.get("x", 0)), self.e))
        if any(v is not None for v in self.n):
            out.append(lambda p: _no_intervalo(float(p.get("y", 0)), self.n))
        if self.zona:
            xs, ys = [q[0] for q in self.zona], [q[1] for q in self.zona]
            caixa = (min(xs), max(xs), min(ys), max(ys))
            out.append(lambda p: caixa[0] <= float(p.get("x", 0)) <= caixa[1] and caixa[2] <= float(p.get("y", 0)) <= caixa[3]
                       and dentro_poligono(float(p["x"]), float(p["y"]), self.zona))
        return out


def avaliar(pontos: list[dict], grupos: list[dict]) -> dict[str, list[int]]:
    """Devolve {id do grupo: índices dos pontos (pela ordem da base)}."""
    por_id = {g["id"]: g for g in grupos if g.get("id")}
    cache: dict[str, set[int]] = {}
    a_calcular: set[str] = set()

    def membros(gid: str) -> set[int]:
        if gid in cache:
            return cache[gid]
        if gid in a_calcular or gid not in por_id:      # referência circular ou grupo apagado
            return set()
        a_calcular.add(gid)
        g = por_id[gid]
        inc, exc = _Criterio(g.get("incluir")), _Criterio(g.get("excluir"))
        conds = inc.condicoes()
        dentro = {i for i, p in enumerate(pontos) if all(c(p) for c in conds)} if conds else set()
        for outro in inc.grupos:
            if outro != gid:
                dentro |= membros(outro)
        conds_exc = exc.condicoes()
        if conds_exc:
            dentro = {i for i in dentro if not any(c(pontos[i]) for c in conds_exc)}
        for outro in exc.grupos:
            if outro != gid:
                dentro -= membros(outro)
        a_calcular.discard(gid)
        cache[gid] = dentro
        return dentro

    return {g["id"]: sorted(membros(g["id"])) for g in grupos if g.get("id")}


def ciclos(grupos: list[dict]) -> list[str]:
    """Nomes dos grupos que se incluem a si próprios por uma cadeia de grupos."""
    por_id = {g["id"]: g for g in grupos}
    refs = {g["id"]: set((g.get("incluir") or {}).get("grupos") or []) | set((g.get("excluir") or {}).get("grupos") or [])
            for g in grupos}
    maus = []
    for gid in refs:
        vistos, pilha = set(), list(refs[gid])
        while pilha:
            x = pilha.pop()
            if x == gid:
                maus.append(por_id[gid].get("nome", gid))
                break
            if x in vistos or x not in refs:
                continue
            vistos.add(x)
            pilha.extend(refs[x])
    return maus


# ---------------------------------------------------------------- validação e limpeza
def limpar(grupos) -> tuple[list[dict] | None, str | None]:
    if not isinstance(grupos, list):
        return None, "Lista de grupos inválida."
    vistos, nomes, out = set(), set(), []
    for k, g in enumerate(grupos):
        if not isinstance(g, dict):
            return None, "Grupo inválido."
        gid = str(g.get("id") or "").strip()
        nome = str(g.get("nome") or "").strip()
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,40}", gid) or gid in vistos:
            return None, "Identificador de grupo inválido."
        if not nome:
            return None, "Todos os grupos precisam de nome."
        if nome.lower() in nomes:
            return None, f"Há dois grupos chamados “{nome}”."
        vistos.add(gid)
        nomes.add(nome.lower())
        inc, exc = g.get("incluir") or {}, g.get("excluir") or {}
        out.append({
            "id": gid, "nome": nome,
            "incluir": {k: inc.get(k) for k in CAMPOS_INCLUIR if inc.get(k) not in (None, "", [], [None, None])},
            "excluir": {k: exc.get(k) for k in CAMPOS_EXCLUIR if exc.get(k) not in (None, "", [])},
            "mostrar_como": str(g["mostrar_como"]) if g.get("mostrar_como") else None,
            "estilo_ponto": str(g["estilo_ponto"]) if g.get("estilo_ponto") else None,
            "estilo_etiqueta": str(g["estilo_etiqueta"]) if g.get("estilo_etiqueta") else None,
            "camada": str(g["camada"]).strip() if str(g.get("camada") or "").strip() else None,
            "cor": g["cor"] if re.fullmatch(r"#[0-9a-fA-F]{6}", str(g.get("cor") or "")) else CORES[k % len(CORES)],
        })
        z = out[-1]["incluir"].get("zona")
        if z is not None and not _zona(z):
            return None, f"A zona de “{nome}” precisa de pelo menos 3 vértices."
    maus = ciclos(out)
    if maus:
        return None, "Grupos que se incluem a si próprios: " + ", ".join(maus) + "."
    return out, None


def resumo_criterios(g: dict, nomes_grupos: dict[str, str]) -> str:
    """Frase curta com as condições do grupo (para a lista)."""
    inc, exc = g.get("incluir") or {}, g.get("excluir") or {}
    partes = []
    if inc.get("codigos"):
        partes.append("códigos " + str(inc["codigos"]))
    if inc.get("descricao"):
        partes.append(f"descrição com “{inc['descricao']}”")
    if inc.get("numeros"):
        partes.append("números " + str(inc["numeros"]))
    if inc.get("origens"):
        partes.append("origem " + " ou ".join(o or "vazia" for o in inc["origens"]))
    if inc.get("fontes"):
        partes.append("fonte " + " ou ".join((f[4:] if f.startswith("csv:") else "pickados") for f in inc["fontes"]))
    for k, rot in (("cota", "cota"), ("e", "E"), ("n", "N")):
        a, b = _intervalo(inc.get(k))
        if a is not None or b is not None:
            partes.append(f"{rot} {'≥ ' + format(a, 'g') if a is not None else ''}{' e ' if a is not None and b is not None else ''}{'≤ ' + format(b, 'g') if b is not None else ''}")
    if _zona(inc.get("zona")):
        partes.append(f"dentro da zona desenhada ({len(inc['zona'])} vértices)")
    txt = " e ".join(partes)
    if inc.get("grupos"):
        g_txt = " + ".join(nomes_grupos.get(x, "?") for x in inc["grupos"])  # noqa: E501
        txt = f"{txt} + grupos {g_txt}" if txt else "grupos " + g_txt
    fora = []
    if exc.get("codigos"):
        fora.append("códigos " + str(exc["codigos"]))
    if exc.get("numeros"):
        fora.append("números " + str(exc["numeros"]))
    if exc.get("origens"):
        fora.append("origem " + ", ".join(o or "vazia" for o in exc["origens"]))
    if exc.get("grupos"):
        fora.append("grupo " + ", ".join(nomes_grupos.get(x, "?") for x in exc["grupos"]))
    if fora:
        txt = (txt or "nada") + ", exceto " + "; ".join(fora)
    return txt or "Sem condições (vazio)"


def tem_estilo(g: dict) -> bool:
    return bool(g.get("mostrar_como") or g.get("estilo_ponto") or g.get("estilo_etiqueta") or g.get("camada"))


def regras_forcadas(pontos: list[dict], grupos: list[dict], regras: dict, base_de=None) -> dict[str, dict]:
    """{número do ponto: regra} para os pontos de grupos com estilo próprio ("mostrar como", estilo de ponto,
    estilo de etiqueta, camada). O primeiro grupo da lista ganha (como a ordem de visualização do Civil 3D).
    base_de(número) dá a regra do código do ponto, para o que o grupo não muda."""
    por_nome = {r["nome"]: r for r in regras.get("regras", [])}
    por_nome.setdefault(regras["regra_geral"]["nome"], regras["regra_geral"])
    ep, ee = regras.get("estilos_ponto") or {}, regras.get("estilos_etiqueta") or {}
    m = avaliar(pontos, grupos)
    out: dict[str, dict] = {}
    for g in grupos:
        if not tem_estilo(g):
            continue
        como = por_nome.get(g.get("mostrar_como") or "")
        for i in m.get(g["id"], []):
            num = str(pontos[i]["num"])
            if num in out:
                continue
            base = como or (base_de(num) if base_de else None) or regras["regra_geral"]
            r = {**base, "nome": f"Grupo {g['nome']}"}
            if g.get("estilo_ponto") in ep:
                r["simbolo"] = dict(ep[g["estilo_ponto"]])
            if g.get("estilo_etiqueta") == "__nenhuma":
                r["etiqueta"] = None
            elif g.get("estilo_etiqueta") in ee:
                r["etiqueta"] = dict(ee[g["estilo_etiqueta"]])
            if g.get("camada"):
                r["camada"] = g["camada"]
            out[num] = r
    return out


# ---------------------------------------------------------------- verificação dos pontos
def _intervalos_fundidos(intervalos):
    """Intervalos ordenados e fundidos (a mesma união), para procurar com bisect: muitos números (seleções de milhares
    de pontos, grupos feitos à mão) avaliam-se depressa."""
    out = []
    for a, b in sorted(intervalos):
        if out and a <= out[-1][1]:
            out[-1][1] = max(out[-1][1], b)
        else:
            out.append([a, b])
    return [x[0] for x in out], [x[1] for x in out]


def _num_em_fundidos(num, inicios, fins, textos) -> bool:
    s = str(num).strip()
    if s.upper() in textos:
        return True
    try:
        v = float(s)
    except ValueError:
        return False
    i = bisect.bisect_right(inicios, v) - 1
    return i >= 0 and v <= fins[i]


def comprimir_numeros(nums) -> str:
    """[1,2,3,7,'PT3'] -> '1-3, 7, PT3' (para criar um grupo com uma lista de pontos)."""
    inteiros = sorted({int(n) for n in nums if str(n).isdigit()})
    outros = sorted({str(n) for n in nums if not str(n).isdigit()})
    partes, i = [], 0
    while i < len(inteiros):
        j = i
        while j + 1 < len(inteiros) and inteiros[j + 1] == inteiros[j] + 1:
            j += 1
        partes.append(str(inteiros[i]) if i == j else f"{inteiros[i]}-{inteiros[j]}")
        i = j + 1
    return ", ".join(partes + outros)


def verificar(pontos: list[dict], regras: dict, tol_coincidentes=0.02, desnivel=2.0, raio=15.0) -> list[dict]:
    """Problemas a rever na base de pontos. Cada um traz os números envolvidos."""
    out = []

    def item(chave, titulo, explicacao, nums, detalhe=None):
        nums = list(dict.fromkeys(str(n) for n in nums))
        out.append({"chave": chave, "titulo": titulo, "explicacao": explicacao, "pontos": len(nums),
                    "numeros": nums, "lista": comprimir_numeros(nums), "detalhe": detalhe or []})

    # 1. números repetidos
    vistos: dict[str, int] = {}
    for p in pontos:
        vistos[str(p.get("num"))] = vistos.get(str(p.get("num")), 0) + 1
    rep = [n for n, c in vistos.items() if c > 1]
    item("repetidos", "Números repetidos", "O mesmo número em mais de um ponto: o CAD e o GNSS vão confundi-los.", rep)

    # 2. pontos coincidentes (planimetria), com números diferentes
    cel, grade, pares = max(tol_coincidentes, 1e-6), {}, []
    for i, p in enumerate(pontos):
        k = (int(float(p["x"]) // cel), int(float(p["y"]) // cel))
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for j in grade.get((k[0] + dx, k[1] + dy), []):
                    q = pontos[j]
                    if str(q["num"]) != str(p["num"]) and \
                            (float(p["x"]) - float(q["x"])) ** 2 + (float(p["y"]) - float(q["y"])) ** 2 <= tol_coincidentes ** 2:
                        pares.append((q, p))
        grade.setdefault(k, []).append(i)
    item("coincidentes", f"Pontos coincidentes (a menos de {tol_coincidentes * 100:g} cm)",
         "Dois pontos no mesmo sítio: duplicados de importações ou picks repetidos. Na superfície, só um entra.",
         [n for a, b in pares for n in (a["num"], b["num"])],
         [f"{a['num']} e {b['num']} (Δz {abs(float(a['z']) - float(b['z'])):.3f} m)" for a, b in pares[:20]])

    # 3. códigos fora da biblioteca (vão para o estilo geral)
    padroes = [q.upper() for r in regras.get("regras", []) for q in r.get("codigos", [])]
    fora: dict[str, list] = {}
    for p in pontos:
        c = codigo_de(p.get("desc"))
        if c and not any(fnmatch.fnmatchcase(c, q) for q in padroes):
            fora.setdefault(c, []).append(p["num"])
    item("codigos", "Códigos que não estão na biblioteca",
         "Saem no DXF com o estilo geral. Acrescente-os no separador Códigos, ou corrija a descrição.",
         [n for v in fora.values() for n in v],
         [f"{c}: {len(v)} {'ponto' if len(v) == 1 else 'pontos'}" for c, v in sorted(fora.items(), key=lambda x: -len(x[1]))[:20]])

    # 4. sem descrição / sem origem
    item("sem_descricao", "Pontos sem descrição", "Sem código, não há estilo nem camada próprios.",
         [p["num"] for p in pontos if not str(p.get("desc") or "").strip()])
    item("sem_origem", "Pontos sem origem", "Não se sabe de onde vieram (drone, SLAM, GNSS...).",
         [p["num"] for p in pontos if not p.get("origem")])

    # 5. cotas suspeitas: muito diferentes da mediana dos vizinhos próximos
    suspeitos, detalhe = [], []
    if len(pontos) >= 8:
        try:
            import numpy as np
            from scipy.spatial import cKDTree
            xy = np.array([[float(p["x"]), float(p["y"])] for p in pontos])
            z = np.array([float(p["z"]) for p in pontos])
            arv = cKDTree(xy)
            dist, viz = arv.query(xy, k=min(7, len(pontos)), distance_upper_bound=raio)
            for i in range(len(pontos)):
                v = [j for d, j in zip(dist[i][1:], viz[i][1:]) if np.isfinite(d)]
                if len(v) < 3:
                    continue
                dif = z[i] - float(np.median(z[v]))
                if abs(dif) > desnivel:
                    suspeitos.append(pontos[i]["num"])
                    detalhe.append((abs(dif), f"{pontos[i]['num']} ({pontos[i].get('desc') or 'sem descrição'}): {dif:+.2f} m"))
        except ImportError:
            pass
    detalhe.sort(reverse=True)
    item("cotas", f"Cotas suspeitas (mais de {desnivel:g} m diferentes dos vizinhos)",
         f"Comparadas com a mediana dos 6 pontos mais próximos num raio de {raio:g} m. "
         "Topos de muro e soleiras podem aparecer aqui com razão: é só para rever.",
         suspeitos, [t for _, t in detalhe[:20]])
    return out
