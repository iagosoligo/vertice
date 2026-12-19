"""redes_ajuste.py — Ajustamento de redes topográficas (estação total) pelo método dos mínimos quadrados.

Modelo (desenho docs/superpowers/specs/2026-12-10-redes-design.md):
- Planimetria 2D: incógnitas E, N dos pontos não fixos e uma orientação ω por estação (serve para a estação livre e
  para a estação em ponto conhecido com ré e vante: no MMQ tudo são direções e distâncias). Direção = azimute − ω;
  distância horizontal reduzida ao plano de projeção (fator de escala × fator de altitude). Os pontos ponderados
  entram como pseudo-observações de coordenadas com o seu σ.
- Altimetria 1D: incógnitas as cotas; desníveis trigonométricos com curvatura e refração (k).
- Qualidade: σ₀, teste χ² a 95%, redundância e resíduo normalizado de cada observação (|w| > 3 → suspeita, por
  eliminação sucessiva como no GNSS, sem tirar nada da solução: quem desliga uma leitura é o utilizador), elipses a
  95% e σ por ponto (Qxx · max(1, σ₀²)).

Unidades angulares: "grados", "graus" (decimais) ou "gms" (ddd.mmss, como as estações exportam). Internamente
radianos; σ dos ângulos do instrumento em segundos sexagesimais.
"""
import math
import idioma

DOIS_PI = 2 * math.pi
R_TERRA = 6381000.0
K_REFRACAO = 0.13
LIMITE_W = 3.0
INSTRUMENTO = {"sigma_hz": 1.0, "sigma_z": 1.0, "sigma_d_mm": 1.0, "sigma_d_ppm": 1.5, "centragem_mm": 1.0,
               "alturas_mm": 1.0}
UNIDADES = ("grados", "graus", "gms")


def para_rad(v, unidade):
    v = float(v)
    if unidade == "grados":
        return v * math.pi / 200
    if unidade == "graus":
        return math.radians(v)
    if unidade == "gms":
        s = -1 if v < 0 else 1
        v = abs(v)
        g = math.floor(v + 1e-12)
        resto = (v - g) * 100
        m = math.floor(resto + 1e-9)
        seg = (resto - m) * 100
        return s * math.radians(g + m / 60 + seg / 3600)
    raise ValueError(idioma.t("Unidade angular desconhecida: {unidade}.", unidade=unidade))


def de_rad(r, unidade):
    if unidade == "grados":
        return r * 200 / math.pi
    if unidade == "graus":
        return math.degrees(r)
    if unidade == "gms":
        s = -1 if r < 0 else 1
        d = abs(math.degrees(r))
        g = math.floor(d)
        m = math.floor((d - g) * 60)
        seg = ((d - g) * 60 - m) * 60
        if seg >= 59.99999995:
            seg, m = 0.0, m + 1
        if m >= 60:
            m, g = 0, g + 1
        return s * (g + m / 100 + seg / 10000)
    raise ValueError(idioma.t("Unidade angular desconhecida: {unidade}.", unidade=unidade))


def _angulo(a):
    """Reduz a (−π, π]."""
    a = math.fmod(a, DOIS_PI)
    if a <= -math.pi:
        a += DOIS_PI
    elif a > math.pi:
        a -= DOIS_PI
    return a


def _media_circular(angs):
    s = sum(math.sin(a) for a in angs)
    c = sum(math.cos(a) for a in angs)
    return math.atan2(s, c) % DOIS_PI


def reduzir(estacao, unidade):
    """Médias das leituras ligadas da estação por ponto visado (CE/CD e séries repetidas)."""
    grupos = {}
    for l in estacao.get("leituras") or []:
        if l.get("ligada") is False or not l.get("ponto"):
            continue
        try:
            hz = para_rad(l["hz"], unidade)
        except (KeyError, TypeError, ValueError):
            continue
        z = l.get("z")
        z = para_rad(z, unidade) if z not in (None, "") else None
        if z is not None and z > math.pi:            # face II
            hz, z = hz - math.pi, DOIS_PI - z
        hz %= DOIS_PI
        d = l.get("d")
        d = float(d) if d not in (None, "") else None
        grupos.setdefault(str(l["ponto"]), []).append({"hz": hz, "z": z, "d": d,
                                                       "tipo_d": l.get("tipo_d") or "inclinada",
                                                       "hp": float(l.get("hp") or 0.0)})
    out = []
    for ponto, ls in grupos.items():
        hz = _media_circular([x["hz"] for x in ls])
        zs = [x["z"] for x in ls if x["z"] is not None]
        tipo = next((x["tipo_d"] for x in ls if x["d"] is not None), "inclinada")
        ds = [x["d"] for x in ls if x["d"] is not None and x["tipo_d"] == tipo]
        d = sum(ds) / len(ds) if ds else None
        out.append({"ponto": ponto, "hz": hz, "z": sum(zs) / len(zs) if zs else None, "d": d, "tipo_d": tipo,
                    "hp": ls[-1]["hp"], "n": len(ls),
                    "desvio_hz": max(abs(_angulo(x["hz"] - hz)) for x in ls),
                    "desvio_d": max((abs(x - d) for x in ds), default=0.0)})
    return out


def fator_escala(epsg, e, n, h):
    """Fator para reduzir distâncias horizontais ao plano de projeção: escala da projeção (só Transversa de Mercator)
    × redução ao nível da cota h."""
    kp = 1.0
    if epsg:
        try:
            from osgeo import osr
            s = osr.SpatialReference()
            if s.ImportFromEPSG(int(epsg)) == 0 and s.IsProjected() and \
                    (s.GetAttrValue("PROJECTION") or "") == "Transverse_Mercator":
                k0 = s.GetProjParm("scale_factor", 1.0)
                fe = s.GetProjParm("false_easting", 0.0)
                kp = k0 * (1 + ((e - fe) / k0) ** 2 / (2 * R_TERRA ** 2))
        except Exception:  # noqa: BLE001 — sem osr ou EPSG desconhecido: sem fator da projeção
            kp = 1.0
    ka = R_TERRA / (R_TERRA + (h or 0.0))
    return {"projecao": kp, "altitude": ka, "total": kp * ka}


# ---------------------------------------------------------------- planimetria

ELIPSE_95 = 2.4477          # √χ²₀,₉₅ com 2 graus de liberdade
COND_MAX = 1e12
def _erro_datum():
    return idioma.t("A rede não tem pontos fixos ou ponderados que chegue para a posição e a orientação.")


def _instr(instrumento, estacao=None):
    i = dict(INSTRUMENTO)
    i.update({k: float(v) for k, v in (instrumento or {}).items() if k in INSTRUMENTO and v not in (None, "")})
    if estacao:
        i.update({k: float(v) for k, v in (estacao.get("instrumento") or {}).items()
                  if k in INSTRUMENTO and v not in (None, "")})
    return i


def _seg_rad(s):
    return float(s) * math.pi / 648000


def _dh(g, fator):
    """Distância horizontal reduzida de uma leitura (média) ou None."""
    if g["d"] is None:
        return None
    if g["tipo_d"] == "horizontal":
        return g["d"] * fator
    if g["z"] is None:
        return None
    return g["d"] * math.sin(g["z"]) * fator


def _az(p, q):
    return math.atan2(q[0] - p[0], q[1] - p[1])


def _reduzidas(estacoes, unidade):
    """(estação, médias das leituras), sem as leituras ao próprio ponto da estação (engano de escrita)."""
    out = []
    for est in estacoes or []:
        if not est.get("ponto"):
            continue
        out.append((est, [g for g in reduzir(est, unidade) if g["ponto"] != str(est["ponto"])]))
    return out


def _a_si_proprias(estacoes):
    return sorted({(str(e.get("id")), str(e.get("ponto"))) for e in estacoes or []
                   for l in e.get("leituras") or [] if str(l.get("ponto")) == str(e.get("ponto"))})


def _desligadas(estacoes, unidade):
    """Cada leitura desligada reduzida sozinha: (estação, grupo)."""
    out = []
    for est in estacoes or []:
        for l in est.get("leituras") or []:
            if l.get("ligada") is False and l.get("ponto"):
                g = reduzir({"leituras": [dict(l, ligada=True)]}, unidade)
                if g:
                    out.append((est, g[0]))
    return out


TOL_ORIENTACAO = 0.002      # rad: leituras que concordam com uma orientação aproximada
TOL_RESSECAO = 0.5          # m: pontos que concordam com uma resseção aproximada
LIMITE_GROSSEIRO = 1.0      # m: leitura que não fecha por mais do que isto com as aproximadas fica fora do ajuste


def _orientacao(p, coords, grupos):
    """Orientação aproximada por consenso: a que mais leituras confirmam (uma leitura com o nome trocado fica de
    fora), com a média circular das que concordam."""
    difs = [(_az(p, coords[g["ponto"]]) - g["hz"]) for g in grupos if g["ponto"] in coords and coords[g["ponto"]] != p]
    if not difs:
        return None
    melhor = max(([d for d in difs if abs(_angulo(d - c)) < TOL_ORIENTACAO] for c in difs), key=len)
    return _media_circular(melhor)


def _resseccao(pares):
    """Semelhança 2D (local → global, em complexos) por consenso: a de cada par de pontos que mais pontos confirmam
    (e escala mais perto de 1), reajustada com esses. Devolve a posição da estação (b) ou None."""
    def ajusta(ps):
        ml = sum(l for l, _ in ps) / len(ps)
        mg = sum(g for _, g in ps) / len(ps)
        den = sum(abs(l - ml) ** 2 for l, _ in ps)
        if den <= 0:
            return None
        a = sum((g - mg) * (l - ml).conjugate() for l, g in ps) / den
        return a, mg - a * ml
    melhor = None
    for i in range(len(pares)):
        for j in range(i + 1, len(pares)):
            s = ajusta([pares[i], pares[j]])
            if s is None:
                continue
            a, b = s
            bons = [pr for pr in pares if abs(a * pr[0] + b - pr[1]) < TOL_RESSECAO]
            nota = (len(bons), -abs(abs(a) - 1))
            if melhor is None or nota > melhor[0]:
                melhor = (nota, bons)
    if melhor is None:
        return None
    s = ajusta(melhor[1]) if len(melhor[1]) >= 2 else None
    return s[1] if s else None


def _consenso_irradiados(coords, conhecidos, reduzidas, fator, voltas=5):
    """Na irradiação a primeira estação que vê um ponto dá-lhe a posição. Depois, com todas as estações
    posicionadas e orientadas, cada ponto não conhecido fica na posição que mais estações confirmam (média das que
    concordam a menos de TOL_RESSECAO), para uma leitura errada não estragar o ponto e deitar fora as boas."""
    for _ in range(voltas):
        cand = {}
        for est, gs in reduzidas:
            p = coords.get(str(est["ponto"]))
            if p is None:
                continue
            w = _orientacao(p, coords, gs)
            if w is None:
                continue
            for g in gs:
                d = _dh(g, fator)
                if d and g["ponto"] not in conhecidos and g["ponto"] != str(est["ponto"]):
                    cand.setdefault(g["ponto"], []).append(
                        (p[0] + d * math.sin(g["hz"] + w), p[1] + d * math.cos(g["hz"] + w)))
        mudou = False
        for nome, cs in cand.items():
            if len(cs) < 2 or nome not in coords:
                continue
            perto = lambda c: [x for x in cs if math.dist(x, c) < TOL_RESSECAO]
            atual = perto(coords[nome])
            melhor = max((perto(c) for c in cs), key=len)
            if len(melhor) > len(atual):
                coords[nome] = (sum(x[0] for x in melhor) / len(melhor), sum(x[1] for x in melhor) / len(melhor))
                mudou = True
        if not mudou:
            return


def aproximadas(pontos, reduzidas, fator):
    """Coordenadas aproximadas por irradiação e por resseção (Helmert 2D) a partir dos pontos com coordenadas."""
    coords = {p["nome"]: (float(p["e"]), float(p["n"])) for p in pontos
              if p.get("estado") in ("fixo", "ponderado") and p.get("e") not in (None, "") and p.get("n") not in (None, "")}
    dadas = {p["nome"]: (float(p["e"]), float(p["n"])) for p in pontos
             if p.get("estado") == "livre" and p.get("e") not in (None, "") and p.get("n") not in (None, "")}
    precisos = set()
    for est, gs in reduzidas:
        if gs:                                     # uma estação ainda sem leituras não conta
            precisos.add(str(est["ponto"]))
            precisos.update(g["ponto"] for g in gs)
    while True:
        mudou = True
        while mudou:
            mudou = False
            for est, gs in reduzidas:
                s = str(est["ponto"])
                if s not in coords:
                    pares = [(complex(_dh(g, fator) * math.sin(g["hz"]), _dh(g, fator) * math.cos(g["hz"])),
                              complex(*coords[g["ponto"]])) for g in gs
                             if g["ponto"] in coords and _dh(g, fator)]
                    if len(pares) < 2:
                        continue
                    b = _resseccao(pares)
                    if b is None:
                        continue
                    coords[s] = (b.real, b.imag)
                    mudou = True
                p = coords[s]
                w = _orientacao(p, coords, gs)
                if w is None:
                    continue
                for g in gs:
                    d = _dh(g, fator)
                    if g["ponto"] not in coords and d:
                        coords[g["ponto"]] = (p[0] + d * math.sin(g["hz"] + w), p[1] + d * math.cos(g["hz"] + w))
                        mudou = True
        falta = [n for n in precisos if n not in coords]
        usar = [n for n in falta if n in dadas]
        if not usar:
            break
        for n in usar:
            coords[n] = dadas[n]
    _consenso_irradiados(coords, {p["nome"] for p in pontos if p.get("estado") in ("fixo", "ponderado")},
                         reduzidas, fator)
    falta = sorted(n for n in precisos if n not in coords)
    if falta:
        raise ValueError(idioma.t("Sem ligação à rede: ") + ", ".join(falta) + ".")
    return coords


def _indeterminados(n_mat, nomes):
    """Nomes das incógnitas que entram nos modos (quase) livres da matriz normal."""
    import numpy as np
    val, vec = np.linalg.eigh(n_mat)
    livres = vec[:, val < max(val.max(), 1e-30) / COND_MAX]
    fracos = []
    for i in np.argsort(-np.abs(livres).max(axis=1)):
        if np.abs(livres[i]).max() > 0.2 and nomes[i] not in fracos:
            fracos.append(nomes[i])
    return fracos


def _resolver(n_mat, b, nomes=None):
    import numpy as np
    if n_mat.size == 0:
        return np.zeros(0), np.zeros((0, 0))
    if not np.all(np.isfinite(n_mat)) or np.linalg.cond(n_mat) > COND_MAX:
        fracos = _indeterminados(n_mat, nomes) if nomes and np.all(np.isfinite(n_mat)) else []
        if fracos:
            raise ValueError(idioma.t("A rede não está determinada: faltam observações para {lista} (ou mais pontos fixos ou ponderados).",
                                      lista=", ".join(fracos[:6])))
        raise ValueError(_erro_datum())
    q = np.linalg.inv(n_mat)
    return q @ b, q


def _qualidade(a_mat, sig, v, q, gl):
    """w, r e as suspeitas (eliminação sucessiva, linearizada na solução)."""
    import numpy as np
    qvv = sig ** 2 - np.einsum("ij,jk,ik->i", a_mat, q, a_mat)
    w = np.where(qvv > 1e-12 * sig ** 2, v / np.sqrt(np.maximum(qvv, 1e-300)), 0.0)
    r = np.where(sig > 0, qvv / sig ** 2, 0.0)
    suspeitas = []
    ativo = np.ones(len(v), bool)
    p = 1 / sig ** 2
    l = v.copy()           # resíduos da solução completa: re-resolver só com as ativas a partir deles
    while ativo.sum() - a_mat.shape[1] > 0:
        aa = a_mat[ativo]
        try:
            nn = aa.T @ (aa * p[ativo, None])
            qq = np.linalg.inv(nn)
        except np.linalg.LinAlgError:
            break
        dx = qq @ (aa.T @ (p[ativo] * -l[ativo]))
        vv = l + a_mat @ dx
        qv = sig ** 2 - np.einsum("ij,jk,ik->i", a_mat, qq, a_mat)
        ww = np.where(ativo & (qv > 1e-12 * sig ** 2), np.abs(vv) / np.sqrt(np.maximum(qv, 1e-300)), 0.0)
        k = int(np.argmax(ww))
        if ww[k] <= LIMITE_W:
            break
        suspeitas.append(k)
        ativo[k] = False
    return w, r, suspeitas


def ajustar_planimetria(pontos, estacoes, unidade, instrumento, fator):
    import numpy as np
    from scipy.stats import chi2
    if not any(p.get("estado") in ("fixo", "ponderado") for p in pontos):
        raise ValueError(_erro_datum())
    reds = _reduzidas(estacoes, unidade)
    coords = aproximadas(pontos, reds, fator)
    reds = [(e, gs) for e, gs in reds if gs]
    grosseiras = []          # (estação, grupo): fora do ajuste, à vista como suspeitas
    limpas = []
    for est, gs in reds:
        p0 = coords[str(est["ponto"])]
        w0 = _orientacao(p0, coords, gs)
        boas = []
        for g in gs:
            q0, dh = coords[g["ponto"]], _dh(g, fator)
            d0 = math.dist(p0, q0)
            fora = (dh is not None and abs(d0 - dh) > LIMITE_GROSSEIRO) or \
                   (w0 is not None and d0 * abs(_angulo(_az(p0, q0) - w0 - g["hz"])) > LIMITE_GROSSEIRO)
            (grosseiras.append((est, g)) if fora and g["ponto"] != str(est["ponto"]) else boas.append(g))
        limpas.append((est, boas))
    reds = limpas
    por_nome = {p["nome"]: p for p in pontos}
    fixos = {n for n, p in por_nome.items() if p.get("estado") == "fixo" and n in coords}
    incog = [n for n in coords if n not in fixos]
    ix = {n: 2 * i for i, n in enumerate(incog)}
    est_ok = [(e, gs) for e, gs in reds if gs]
    iw = {e["id"]: 2 * len(incog) + i for i, (e, _) in enumerate(est_ok)}
    u = 2 * len(incog) + len(est_ok)
    omega = {e["id"]: _orientacao(coords[str(e["ponto"])], coords, gs) or 0.0 for e, gs in est_ok}
    nomes_x = [n for n in incog for _ in (0, 1)] + [idioma.t("a orientação da estação {estacao}", estacao=e["id"]) for e, _ in est_ok]

    obs = []        # (tipo, est, alvo, medido, sigma, instr)
    for est, gs in est_ok:
        i = _instr(instrumento, est)
        c = i["centragem_mm"] / 1000
        for g in gs:
            d0 = math.dist(coords[str(est["ponto"])], coords[g["ponto"]]) or 1.0
            obs.append(("direcao", est, g["ponto"], g["hz"], math.sqrt(_seg_rad(i["sigma_hz"]) ** 2 + 2 * c ** 2 / d0 ** 2)))
            dh = _dh(g, fator)
            if dh:
                sd = i["sigma_d_mm"] / 1000 + i["sigma_d_ppm"] * dh * 1e-6
                obs.append(("distancia", est, g["ponto"], dh, math.sqrt(sd ** 2 + 2 * c ** 2)))
    for n, p in por_nome.items():
        if p.get("estado") == "ponderado" and n in coords:
            obs.append(("coord_e", None, n, float(p["e"]), float(p.get("se") or 0.02)))
            obs.append(("coord_n", None, n, float(p["n"]), float(p.get("sn") or 0.02)))
    m = len(obs)
    if m == 0:
        raise ValueError(idioma.t("Não há observações para ajustar."))
    sig = np.array([o[4] for o in obs])
    p_vec = 1 / sig ** 2

    def calcular():
        a_mat = np.zeros((m, u))
        calc = np.zeros(m)
        for k, (tipo, est, alvo, med, _) in enumerate(obs):
            if tipo in ("coord_e", "coord_n"):
                j = 0 if tipo == "coord_e" else 1
                calc[k] = coords[alvo][j]
                if alvo in ix:
                    a_mat[k, ix[alvo] + j] = 1
                continue
            s = str(est["ponto"])
            pe, pa = coords[s], coords[alvo]
            de, dn = pa[0] - pe[0], pa[1] - pe[1]
            d2 = de * de + dn * dn
            if tipo == "direcao":
                calc[k] = _az(pe, pa) - omega[est["id"]]
                g = (dn / d2, -de / d2)
                a_mat[k, iw[est["id"]]] = -1
            else:
                dd = math.sqrt(d2)
                calc[k] = dd
                g = (de / dd, dn / dd)
            if alvo in ix:
                a_mat[k, ix[alvo]], a_mat[k, ix[alvo] + 1] = g
            if s in ix:
                a_mat[k, ix[s]] -= g[0]
                a_mat[k, ix[s] + 1] -= g[1]
        return a_mat, calc

    def fecho(calc):
        l = np.array([o[3] for o in obs]) - calc
        for k, o in enumerate(obs):
            if o[0] == "direcao":
                l[k] = _angulo(l[k])
        return l

    it = 0
    while True:
        it += 1
        a_mat, calc = calcular()
        l = fecho(calc)
        dx, q = _resolver(a_mat.T @ (a_mat * p_vec[:, None]), a_mat.T @ (p_vec * l), nomes_x)
        for n in incog:
            coords[n] = (coords[n][0] + dx[ix[n]], coords[n][1] + dx[ix[n] + 1])
        for e, _ in est_ok:
            omega[e["id"]] += dx[iw[e["id"]]]
        if np.max(np.abs(dx[:2 * len(incog)]), initial=0.0) < 1e-5:
            break
        if it >= 20:
            raise ValueError(idioma.t("O ajuste não convergiu em 20 iterações: confira as leituras e as coordenadas de partida."))
    a_mat, calc = calcular()
    v = -fecho(calc)                    # resíduo = ajustado − medido
    _, q = _resolver(a_mat.T @ (a_mat * p_vec[:, None]), np.zeros(u))
    gl = m - u
    vtpv = float(v @ (p_vec * v))
    sigma0 = math.sqrt(vtpv / gl) if gl > 0 else None
    teste = None
    if gl > 0:
        inf, sup = chi2.ppf(0.025, gl), chi2.ppf(0.975, gl)
        teste = {"valor": vtpv, "inf": float(inf), "sup": float(sup), "passa": bool(inf <= vtpv <= sup)}
    w, r, susp = _qualidade(a_mat, sig, v, q, gl) if gl > 0 else (np.zeros(m), np.zeros(m), [])
    escala = max(1.0, sigma0 ** 2) if sigma0 else 1.0

    observacoes = []
    for k, (tipo, est, alvo, med, s) in enumerate(obs):
        observacoes.append({"estacao": est["id"] if est else None, "ponto": alvo,
                            "tipo": "coordenada" if tipo.startswith("coord") else tipo,
                            "eixo": tipo[-1] if tipo.startswith("coord") else None,
                            "medido": med, "ajustado": med + float(v[k]), "residuo": float(v[k]), "sigma": s,
                            "w": float(w[k]), "r": float(r[k]), "suspeita": k in susp, "grosseira": False,
                            "ligada": True})
    fora = [(e, g, False) for e, g in _desligadas(estacoes, unidade)] + [(e, g, True) for e, g in grosseiras]
    for est, g, grosseira in fora:
        s = str(est["ponto"])
        if est["id"] not in omega or s not in coords or g["ponto"] not in coords:
            continue
        pe, pa = coords[s], coords[g["ponto"]]
        base = {"estacao": est["id"], "ponto": g["ponto"], "eixo": None, "sigma": None, "w": None, "r": None,
                "suspeita": grosseira, "grosseira": grosseira, "ligada": grosseira}
        calc_d = _angulo(_az(pe, pa) - omega[est["id"]]) % DOIS_PI
        observacoes.append(dict(base, tipo="direcao", medido=g["hz"], ajustado=calc_d,
                                residuo=_angulo(calc_d - g["hz"])))
        dh = _dh(g, fator)
        if dh:
            dd = math.dist(pe, pa)
            observacoes.append(dict(base, tipo="distancia", medido=dh, ajustado=dd, residuo=dd - dh))

    saida = []
    for n in coords:
        p = por_nome.get(n, {})
        estado = p.get("estado", "livre")
        item = {"nome": n, "e": coords[n][0], "n": coords[n][1], "se": 0.0, "sn": 0.0, "elipse": None,
                "estado": estado, "verificado": True}
        if n in ix:
            j = ix[n]
            cxx = q[j:j + 2, j:j + 2] * escala
            item["se"], item["sn"] = math.sqrt(max(cxx[0, 0], 0)), math.sqrt(max(cxx[1, 1], 0))
            val, vec = np.linalg.eigh(cxx)
            item["elipse"] = {"a": math.sqrt(max(val[1], 0)) * ELIPSE_95, "b": math.sqrt(max(val[0], 0)) * ELIPSE_95,
                              "az": math.atan2(vec[0, 1], vec[1, 1]) % math.pi}
            proprias = [o for o in observacoes if o["r"] is not None and o["tipo"] != "coordenada" and n in (o["ponto"], _ponto_est(estacoes, o["estacao"]))]
            item["verificado"] = any(o["r"] >= 0.01 for o in proprias) if gl > 0 else False
        saida.append(item)
    orient = [{"estacao": e["id"], "valor": omega[e["id"]] % DOIS_PI,
               "sigma": math.sqrt(max(q[iw[e["id"]], iw[e["id"]]] * escala, 0))} for e, _ in est_ok]
    return {"sigma0": sigma0, "gl": gl, "chi2": teste, "iteracoes": it, "pontos": saida, "orientacoes": orient,
            "observacoes": observacoes, "grosseiras": [[e["id"], g["ponto"]] for e, g in grosseiras]}


def _ponto_est(estacoes, eid):
    for e in estacoes or []:
        if e.get("id") == eid:
            return str(e.get("ponto"))
    return None


# ---------------------------------------------------------------- altimetria e ajuste completo

def desnivel(d, z, hi, hp, k=K_REFRACAO, tipo_d="inclinada"):
    """Desnível estação → ponto visado (do terreno ao terreno), com curvatura e refração."""
    if tipo_d == "horizontal":
        dh = d
        dv = d / math.tan(z) if abs(math.sin(z)) > 1e-12 else 0.0
    else:
        dh = d * math.sin(z)
        dv = d * math.cos(z)
    return dv + (1 - k) * dh ** 2 / (2 * R_TERRA) + hi - hp


def _tem(v):
    return v not in (None, "")


def ajustar_altimetria(pontos, estacoes, unidade, instrumento, k, excluir=()):
    import numpy as np
    from scipy.stats import chi2
    por_nome = {p["nome"]: p for p in pontos}
    conhecidos = {n for n, p in por_nome.items() if p.get("estado") in ("fixo", "ponderado") and _tem(p.get("h"))}
    if not conhecidos:
        return None
    obs = []         # (est, alvo, Δh, σ)
    for est, gs in _reduzidas(estacoes, unidade):
        i = _instr(instrumento, est)
        hi = float(est.get("hi") or 0.0)
        for g in gs:
            if g["z"] is None or g["d"] is None or (est["id"], g["ponto"]) in excluir:
                continue
            dz = desnivel(g["d"], g["z"], hi, g["hp"], k, g["tipo_d"])
            sd = i["sigma_d_mm"] / 1000 + i["sigma_d_ppm"] * g["d"] * 1e-6
            s = math.sqrt((math.cos(g["z"]) * sd) ** 2 + (g["d"] * math.sin(g["z"]) * _seg_rad(i["sigma_z"])) ** 2
                          + 2 * (i["alturas_mm"] / 1000) ** 2)
            obs.append((est, g["ponto"], dz, s))
    # pontos ligados às cotas conhecidas pelos desníveis
    viz = {}
    for est, alvo, _, _ in obs:
        s = str(est["ponto"])
        viz.setdefault(s, set()).add(alvo)
        viz.setdefault(alvo, set()).add(s)
    ligados, fila = set(conhecidos), list(conhecidos)
    while fila:
        n = fila.pop()
        for m in viz.get(n, ()):
            if m not in ligados:
                ligados.add(m)
                fila.append(m)
    obs = [o for o in obs if str(o[0]["ponto"]) in ligados and o[1] in ligados]
    fixos = {n for n in conhecidos if por_nome[n].get("estado") == "fixo"}
    usados = sorted({str(o[0]["ponto"]) for o in obs} | {o[1] for o in obs} | conhecidos)
    incog = [n for n in usados if n not in fixos]
    ix = {n: i for i, n in enumerate(incog)}
    cota = {n: float(por_nome[n]["h"]) for n in conhecidos}
    linhas = []      # (coefs, medido, calc0, σ, tipo, est, alvo)
    for est, alvo, dz, s in obs:
        linhas.append(("desnivel", est, alvo, dz, s))
    for n in conhecidos - fixos:
        linhas.append(("coordenada", None, n, cota[n], float(por_nome[n].get("sh") or 0.03)))
    m, u = len(linhas), len(incog)
    if m == 0:
        return None
    a_mat = np.zeros((m, u))
    l = np.zeros(m)
    for k_, (tipo, est, alvo, med, _) in enumerate(linhas):
        fixo_parte = 0.0
        if tipo == "desnivel":
            s = str(est["ponto"])
            for nome, sinal in ((alvo, 1), (s, -1)):
                if nome in ix:
                    a_mat[k_, ix[nome]] += sinal
                else:
                    fixo_parte += sinal * cota[nome]
        else:
            a_mat[k_, ix[alvo]] = 1
        l[k_] = med - fixo_parte
    sig = np.array([x[4] for x in linhas])
    p_vec = 1 / sig ** 2
    x, q = _resolver(a_mat.T @ (a_mat * p_vec[:, None]), a_mat.T @ (p_vec * l))
    v = a_mat @ x - l
    gl = m - u
    vtpv = float(v @ (p_vec * v))
    sigma0 = math.sqrt(vtpv / gl) if gl > 0 else None
    teste = None
    if gl > 0:
        inf, sup = chi2.ppf(0.025, gl), chi2.ppf(0.975, gl)
        teste = {"valor": vtpv, "inf": float(inf), "sup": float(sup), "passa": bool(inf <= vtpv <= sup)}
    w, r, susp = _qualidade(a_mat, sig, v, q, gl) if gl > 0 else (np.zeros(m), np.zeros(m), [])
    escala = max(1.0, sigma0 ** 2) if sigma0 else 1.0
    observacoes = [{"estacao": est["id"] if est else None, "ponto": alvo, "tipo": tipo, "eixo": "h" if est is None else None,
                    "medido": med, "ajustado": med + float(v[i]), "residuo": float(v[i]), "sigma": s, "w": float(w[i]),
                    "r": float(r[i]), "suspeita": i in susp, "grosseira": False, "ligada": True}
                   for i, (tipo, est, alvo, med, s) in enumerate(linhas)]
    saida = []
    for n in usados:
        if n in ix:
            h, sh = float(x[ix[n]]), math.sqrt(max(q[ix[n], ix[n]] * escala, 0))
            proprias = [o for o in observacoes if o["tipo"] == "desnivel" and n in (o["ponto"], _ponto_est(estacoes, o["estacao"]))]
            verif = gl > 0 and any(o["r"] >= 0.01 for o in proprias)
        else:
            h, sh, verif = cota[n], 0.0, True
        saida.append({"nome": n, "h": h, "sh": sh, "estado": por_nome.get(n, {}).get("estado", "livre"), "verificado": verif})
    return {"sigma0": sigma0, "gl": gl, "chi2": teste, "pontos": saida, "observacoes": observacoes,
            "sem_cota": sorted(set(viz) - ligados)}


TOL_PRISMA = 0.015      # m: o desnível fecha com uma altura de prisma "redonda" (múltiplo de 10 cm) a menos disto
MAX_DICAS_PRISMA = 8


def _dicas_prisma(pontos, estacoes, unidade, instr, k, excluir, alt):
    """Para cada desnível suspeito: ajusta a altimetria sem ele e vê se o que falta é uma troca de altura do prisma
    (a altura que fecha o desnível é um múltiplo de 10 cm). Devolve {(estação, ponto): (hp escrita, hp que fecha)}."""
    hps = {(est["id"], g["ponto"]): g["hp"] for est, gs in _reduzidas(estacoes, unidade) for g in gs}
    susp = sorted((o for o in alt["observacoes"] if o["tipo"] == "desnivel" and o["suspeita"]),
                  key=lambda o: -abs(o["w"]))[:MAX_DICAS_PRISMA]
    dicas = {}
    for o in susp:
        chave = (o["estacao"], o["ponto"])
        hp = hps.get(chave)
        s = _ponto_est(estacoes, o["estacao"])
        if hp is None or s is None:
            continue
        sem = ajustar_altimetria(pontos, estacoes, unidade, instr, k, set(excluir) | {chave})
        cotas = {p["nome"]: p["h"] for p in (sem or {}).get("pontos", [])}
        if s not in cotas or o["ponto"] not in cotas:
            continue
        e = o["medido"] - (cotas[o["ponto"]] - cotas[s])
        nova = float(hp) + e
        redonda = round(nova, 1)
        if abs(e) >= 0.05 and redonda > 0 and abs(nova - redonda) <= TOL_PRISMA:
            dicas[chave] = (float(hp), redonda)
    return dicas


def _m2(v):
    return idioma.num(v, 2)


def _fator_rede(rede, epsg):
    f = rede.get("fator")
    if f in (None, "", "auto"):
        kn = [p for p in rede.get("pontos") or [] if p.get("estado") in ("fixo", "ponderado") and _tem(p.get("e"))]
        if not kn:
            return fator_escala(None, 0, 0, 0)
        e = sum(float(p["e"]) for p in kn) / len(kn)
        n = sum(float(p["n"]) for p in kn) / len(kn)
        hs = [float(p["h"]) for p in kn if _tem(p.get("h"))]
        return fator_escala(epsg, e, n, sum(hs) / len(hs) if hs else 0.0)
    return {"projecao": float(f), "altitude": 1.0, "total": float(f)}


LIMITE_FIXO = 3.0       # um fixo solto que se afasta mais de 3 σ das coordenadas dadas "não encaixa"


def _aviso_nao_encaixa(x, base):
    """O aviso de um ponto de controlo que não encaixa (frases inteiras: com ou sem cota, primeira volta ou seguintes)."""
    v = {"nome": x["nome"], "d": _cm(math.hypot(x["de"], x["dn"])), "s0": _dec2(base["sigma0"]), "s1": _dec2(x["sigma0"])}
    cota = x.get("dh") is not None and x["wh"] > LIMITE_FIXO
    if cota:
        v["dh"] = _cm(abs(x["dh"]))
    if x.get("volta", 1) == 1:
        if cota:
            return idioma.t("O ponto {nome} não encaixa: solto, fica a {d} cm das coordenadas dadas e {dh} cm na cota "
                            "(σ₀ da planimetria passa de {s0} para {s1}). Confira as coordenadas de controlo.", **v)
        return idioma.t("O ponto {nome} não encaixa: solto, fica a {d} cm das coordenadas dadas "
                        "(σ₀ da planimetria passa de {s0} para {s1}). Confira as coordenadas de controlo.", **v)
    if cota:
        return idioma.t("O ponto {nome} não encaixa: solto, fica a {d} cm das coordenadas dadas e {dh} cm na cota "
                        "(com os anteriores soltos; σ₀ da planimetria {s1}). Confira as coordenadas de controlo.", **v)
    return idioma.t("O ponto {nome} não encaixa: solto, fica a {d} cm das coordenadas dadas "
                    "(com os anteriores soltos; σ₀ da planimetria {s1}). Confira as coordenadas de controlo.", **v)


def _cm(v):
    return idioma.num(v * 100, 1)


def _dec2(v):
    return idioma.num(v or 0, 2)


def testar_fixos(rede, epsg):
    """Volta a ajustar a rede uma vez por cada ponto fixo ou ponderado, com esse ponto solto (livre, as coordenadas
    dadas só como aproximadas). Diz quanto se afasta das coordenadas dadas (ΔE, ΔN, Δh = ajustado − dado), com o seu σ,
    e o σ₀ da planimetria sem ele: um controlo mau mexe-se muito e o σ₀ baixa. O σ conta também com a precisão das
    coordenadas dadas (se/sn/sh do ponto, por omissão 2 cm e 3 cm, também nos fixos). Não grava nada."""
    import copy
    unidade = rede.get("unidade") or "grados"
    k = float(rede["k"]) if _tem(rede.get("k")) else K_REFRACAO
    fator = _fator_rede(rede, epsg)["total"]
    instr = rede.get("instrumento") or {}
    estacoes = rede.get("estacoes") or []
    base = ajustar_planimetria(rede.get("pontos") or [], estacoes, unidade, instr, fator)
    testados = [p for p in rede.get("pontos") or []
                if p.get("estado") in ("fixo", "ponderado") and _tem(p.get("e")) and _tem(p.get("n"))]

    def solto(p, soltos):
        pontos = copy.deepcopy(rede.get("pontos") or [])
        for q in pontos:
            if q["nome"] == p["nome"] or q["nome"] in soltos:
                q["estado"] = "livre"
        item = {"nome": p["nome"], "estado": p["estado"]}
        try:
            plan = ajustar_planimetria(pontos, estacoes, unidade, instr, fator)
        except ValueError as e:
            item["erro"] = str(e)
            return item
        alt = ajustar_altimetria(pontos, estacoes, unidade, instr, k, {tuple(x) for x in plan["grosseiras"]})
        aj = next(x for x in plan["pontos"] if x["nome"] == p["nome"])
        se = math.hypot(aj["se"], float(p.get("se") or 0.02))
        sn = math.hypot(aj["sn"], float(p.get("sn") or 0.02))
        de, dn = aj["e"] - float(p["e"]), aj["n"] - float(p["n"])
        item.update(de=de, dn=dn, se=se, sn=sn, sigma0=plan["sigma0"],
                    w=math.hypot(de / se if se else 0.0, dn / sn if sn else 0.0))
        ah = next((x for x in (alt or {}).get("pontos", []) if x["nome"] == p["nome"]), None)
        if ah is not None and _tem(p.get("h")):
            sh = math.hypot(ah["sh"], float(p.get("sh") or 0.03))
            item.update(dh=ah["h"] - float(p["h"]), sh=sh)
            item["wh"] = abs(item["dh"]) / sh if sh else 0.0
        else:
            item.update(dh=None, sh=None, wh=0.0)
        item["nao_encaixa"] = False
        return item

    # 1.ª volta: cada um solto com os outros todos fixos (os valores que se mostram)
    res = {p["nome"]: solto(p, set()) for p in testados}
    # eliminação sucessiva: o que, solto, mais baixa o σ₀ fica solto e testam-se os restantes outra vez (um controlo
    # mau "puxa" os vizinhos, que sozinhos também parecem não encaixar)
    soltos, volta = [], res
    while len(soltos) < len(testados) - 1:
        maus = [x for x in volta.values() if "erro" not in x and (x["w"] > LIMITE_FIXO or x["wh"] > LIMITE_FIXO)]
        if not maus:
            break
        plan_maus = [x for x in maus if x["w"] > LIMITE_FIXO]
        pior = min(plan_maus, key=lambda x: x["sigma0"] or 0) if plan_maus else max(maus, key=lambda x: x["wh"])
        res[pior["nome"]] = dict(pior, nao_encaixa=True, volta=len(soltos) + 1)
        soltos.append(pior["nome"])
        volta = {p["nome"]: solto(p, set(soltos)) for p in testados if p["nome"] not in soltos}
    saida = sorted(res.values(), key=lambda x: (-1 if "erro" in x else 0, not x.get("nao_encaixa"),
                                                -max(x.get("w", 0.0), x.get("wh", 0.0))))
    avisos = [_aviso_nao_encaixa(x, base) for x in saida if x.get("nao_encaixa")]
    return {"sigma0": base["sigma0"], "pontos": saida, "avisos": avisos}


def ajustar(rede, epsg):
    from datetime import datetime
    unidade = rede.get("unidade") or "grados"
    if unidade not in UNIDADES:
        raise ValueError(idioma.t("Unidade angular desconhecida: {unidade}.", unidade=unidade))
    k = float(rede["k"]) if _tem(rede.get("k")) else K_REFRACAO
    fator = _fator_rede(rede, epsg)
    pontos, estacoes, instr = rede.get("pontos") or [], rede.get("estacoes") or [], rede.get("instrumento") or {}
    plan = ajustar_planimetria(pontos, estacoes, unidade, instr, fator["total"])
    alt = ajustar_altimetria(pontos, estacoes, unidade, instr, k, {tuple(x) for x in plan["grosseiras"]})
    avisos = []
    proprias = _a_si_proprias(estacoes)
    if proprias:
        avisos.append(idioma.t("Leituras ao próprio ponto da estação foram ignoradas: {lista}.",
                               lista=", ".join(f"{e} → {p}" for e, p in proprias)))
    if plan["grosseiras"]:
        avisos.append(idioma.t("Leituras que não fecham por mais de 1 m ficaram fora do ajuste (confira o nome do ponto): {lista}.",
                               lista=", ".join(f"{e} → {p}" for e, p in plan["grosseiras"])))
    if alt is None:
        avisos.append(idioma.t("Sem cota conhecida: a altimetria não foi ajustada."))
    else:
        sem = sorted({p["nome"] for p in plan["pontos"]} - {p["nome"] for p in alt["pontos"]})
        if sem:
            avisos.append(idioma.t("Sem leituras verticais ligadas a uma cota conhecida: {lista} ficam sem cota.", lista=", ".join(sem)))
    for nome, parte in (("planimetria", plan), ("altimetria", alt)):
        if parte and parte.get("chi2") and not parte["chi2"]["passa"]:
            s0 = str(round(parte["sigma0"], 2))
            s0 = s0 if idioma.num(0.5, 1) == "0.5" else s0.replace(".", ",")      # como antes, com o separador do idioma
            frase = (idioma.t("O teste χ² não passa na planimetria (σ₀ = {s0}): veja as leituras suspeitas e os desvios-padrão do instrumento.", s0=s0)
                     if nome == "planimetria" else
                     idioma.t("O teste χ² não passa na altimetria (σ₀ = {s0}): veja as leituras suspeitas e os desvios-padrão do instrumento.", s0=s0))
            avisos.append(frase)
    nao_verif = [p["nome"] for p in plan["pontos"] if not p["verificado"] and p["estado"] != "fixo"]
    if nao_verif:
        avisos.append(idioma.t("Sem verificação (lidos de uma só estação): {lista}.", lista=", ".join(nao_verif)))
    suspeitas = [{"estacao": o["estacao"], "ponto": o["ponto"], "tipo": o["tipo"], "w": o["w"]}
                 for parte in (plan, alt) if parte for o in parte["observacoes"] if o["suspeita"]]
    if alt:
        dicas = _dicas_prisma(pontos, estacoes, unidade, instr, k, {tuple(x) for x in plan["grosseiras"]}, alt)
        for s in suspeitas:
            d = dicas.get((s["estacao"], s["ponto"])) if s["tipo"] == "desnivel" else None
            if d:
                s["dica"] = idioma.t("fecha com prisma de {nova} m (está {atual} m)", nova=_m2(d[1]), atual=_m2(d[0]))
        for (e, p), (hp, nova) in dicas.items():
            avisos.append(idioma.t("{e} → {p}: o desnível fecha se o prisma for {nova} m em vez de {hp} m — confira a altura do prisma.",
                                   e=e, p=p, nova=_m2(nova), hp=_m2(hp)))
    return {"data": datetime.now().isoformat(timespec="seconds"),
            "opcoes": {"unidade": unidade, "fator": fator, "k": k}, "planimetria": plan, "altimetria": alt,
            "avisos": avisos, "suspeitas": suspeitas}
