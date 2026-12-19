"""test_redes.py — Separador Redes: ajustamento de poligonais e redes por MMQ (redes_ajuste.py), leitores da caderneta
do Civil 3D e de CSV (redes_ler.py), servidor (redes.py) e relatório. Numa cópia do programa (ambiente.py).
O ensaio real (poligonal P1, Bloco 5) só lê uma pasta indicada em VERTICE_ENSAIO_POLIGONAL e salta se a pasta não existir.
Correr: python testes/correr.py"""
import math
import os
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ambiente  # noqa: E402

AMB = None


def setUpModule():
    global AMB
    AMB = ambiente.Ambiente()


def tearDownModule():
    AMB.fechar()


class RedesUnidades(unittest.TestCase):
    def test_unidades(self):
        import redes_ajuste as A
        self.assertAlmostEqual(A.para_rad(200, "grados"), math.pi, places=12)
        self.assertAlmostEqual(A.para_rad(180, "graus"), math.pi, places=12)
        self.assertAlmostEqual(A.para_rad(45.3000, "gms"), math.radians(45.5), places=12)
        self.assertAlmostEqual(A.de_rad(math.pi / 2, "grados"), 100, places=9)
        self.assertAlmostEqual(A.de_rad(math.radians(45.5), "gms"), 45.3, places=9)

    def test_reduzir_ce_cd(self):
        import redes_ajuste as A
        est = {"id": "S1", "ponto": "S1", "hi": 1.5, "leituras": [
            {"ponto": "A", "hz": 50.0000, "z": 99.0000, "d": 100.000, "tipo_d": "inclinada", "hp": 1.6, "ligada": True},
            {"ponto": "A", "hz": 250.0010, "z": 301.0010, "d": 100.002, "tipo_d": "inclinada", "hp": 1.6, "ligada": True}]}
        r = A.reduzir(est, "grados")
        self.assertEqual(len(r), 1)
        g = r[0]
        self.assertEqual(g["n"], 2)
        self.assertAlmostEqual(g["hz"], A.para_rad(50.0005, "grados"), places=10)
        self.assertAlmostEqual(g["z"], A.para_rad(98.9995, "grados"), places=10)
        self.assertAlmostEqual(g["d"], 100.001, places=9)

    def test_reduzir_zero(self):
        import redes_ajuste as A
        est = {"id": "S1", "ponto": "S1", "hi": 0, "leituras": [
            {"ponto": "A", "hz": 399.9990, "z": 100, "d": 10, "tipo_d": "inclinada", "hp": 0, "ligada": True},
            {"ponto": "A", "hz": 0.0010, "z": 100, "d": 10, "tipo_d": "inclinada", "hp": 0, "ligada": True}]}
        h = A.reduzir(est, "grados")[0]["hz"]
        self.assertLess(min(abs(h), abs(h - 2 * math.pi)), 1e-9)

    def test_reduzir_desligada(self):
        import redes_ajuste as A
        est = {"id": "S1", "ponto": "S1", "hi": 0, "leituras": [
            {"ponto": "A", "hz": 10, "z": 100, "d": 10, "tipo_d": "inclinada", "hp": 0, "ligada": True},
            {"ponto": "A", "hz": 20, "z": 100, "d": 10, "tipo_d": "inclinada", "hp": 0, "ligada": False}]}
        r = A.reduzir(est, "grados")
        self.assertEqual(r[0]["n"], 1)
        self.assertAlmostEqual(r[0]["hz"], A.para_rad(10, "grados"), places=12)

    def test_fator_ptm06(self):
        import redes_ajuste as A
        self.assertAlmostEqual(A.fator_escala(3763, -52000, 219000, 0)["projecao"],
                               1 + 52000 ** 2 / (2 * 6381000 ** 2), places=9)
        self.assertAlmostEqual(A.fator_escala(3763, 0, 0, 100)["altitude"], 6381000 / 6381100, places=12)
        self.assertEqual(A.fator_escala(None, 0, 0, 0)["total"], 1)



VERDADE = {"A": (1000.0, 1000.0, 50.0), "B": (1600.0, 1050.0, 55.0), "C": (1300.0, 1500.0, 60.0),
           "S1": (1100.0, 1150.0, 52.0), "S2": (1300.0, 1100.0, 53.0), "S3": (1500.0, 1200.0, 56.0),
           "S4": (1350.0, 1350.0, 58.0), "P1": (1200.0, 1050.0, 51.0), "P2": (1250.0, 1250.0, 54.0),
           "P3": (1450.0, 1050.0, 54.0), "P4": (1550.0, 1350.0, 57.0), "P5": (1400.0, 1450.0, 59.0),
           "P6": (1250.0, 1450.0, 57.0)}
VISADAS = {"S1": ["A", "B", "C", "P1", "P2", "S2"], "S2": ["S1", "P1", "P2", "P3", "B", "S4"],
           "S3": ["S2", "P3", "B", "P4", "S4", "P5"], "S4": ["S2", "S3", "P4", "P5", "C", "P6"]}
OMEGAS = {"S1": 0.3, "S2": 1.7, "S3": 4.0, "S4": 5.9}


def _leitura(est, alvo, omega, hi=1.5, hp=1.6, k=0.13):
    import redes_ajuste as A
    (e1, n1, h1), (e2, n2, h2) = VERDADE[est], VERDADE[alvo]
    dh = math.hypot(e2 - e1, n2 - n1)
    az = math.atan2(e2 - e1, n2 - n1)
    v = (h2 - h1) - (1 - k) * dh ** 2 / (2 * A.R_TERRA) - hi + hp
    return {"ponto": alvo, "hz": A.de_rad((az - omega) % (2 * math.pi), "grados"),
            "z": A.de_rad(math.atan2(dh, v), "grados"), "d": math.hypot(dh, v), "tipo_d": "inclinada",
            "hp": hp, "ligada": True, "papel": "irradiação"}


def _rede_ensaio(visadas=None, conhecidos=("A", "B", "C"), zero=False):
    """Rede inventada com observações exatas: conhecidos fixos, o resto livre (sem coordenadas)."""
    visadas = visadas or VISADAS
    estacoes = []
    for s, alvos in visadas.items():
        omega = OMEGAS.get(s, 0.0)
        if zero:          # a primeira leitura de cada estação fica em 399,99… gon
            e1, n1, _ = VERDADE[s]
            e2, n2, _ = VERDADE[alvos[0]]
            omega = math.atan2(e2 - e1, n2 - n1) + 1e-6
        estacoes.append({"id": s, "ponto": s, "hi": 1.5, "leituras": [_leitura(s, a, omega) for a in alvos]})
    pontos = [{"nome": c, "e": VERDADE[c][0], "n": VERDADE[c][1], "h": VERDADE[c][2], "estado": "fixo",
               "se": 0.02, "sn": 0.02, "sh": 0.03, "origem": "manual"} for c in conhecidos]
    return {"nome": "Ensaio", "unidade": "grados", "instrumento": {}, "fator": 1, "k": 0.13,
            "pontos": pontos, "estacoes": estacoes}


def _leit(rede, est, alvo):
    e = next(x for x in rede["estacoes"] if x["id"] == est)
    return next(l for l in e["leituras"] if l["ponto"] == alvo)


class RedesPlanimetria(unittest.TestCase):
    def _ajustar(self, rede):
        import redes_ajuste as A
        return A.ajustar_planimetria(rede["pontos"], rede["estacoes"], "grados", A.INSTRUMENTO, 1.0)

    def _confere(self, r, tol=1e-6, nomes=None):
        pts = {p["nome"]: p for p in r["pontos"]}
        for nome in nomes or [n for n in VERDADE if n in pts]:
            self.assertAlmostEqual(pts[nome]["e"], VERDADE[nome][0], delta=tol, msg=nome)
            self.assertAlmostEqual(pts[nome]["n"], VERDADE[nome][1], delta=tol, msg=nome)
        return pts

    def test_exata(self):
        r = self._ajustar(_rede_ensaio())
        self._confere(r)
        self.assertLess(r["sigma0"] ** 2 * r["gl"], 1e-8)
        self.assertFalse([o for o in r["observacoes"] if o["suspeita"]])

    def test_resseccao(self):
        r = self._ajustar(_rede_ensaio({"S1": ["A", "B", "C"]}))
        self._confere(r, nomes=["S1"])
        self.assertEqual(r["gl"], 3)

    def test_erro_grosseiro(self):
        rede = _rede_ensaio()
        _leit(rede, "S2", "P3")["d"] += 0.05
        r = self._ajustar(rede)
        dist = [o for o in r["observacoes"] if o["tipo"] == "distancia"]
        pior = max(dist, key=lambda o: abs(o["w"]))
        self.assertEqual((pior["estacao"], pior["ponto"]), ("S2", "P3"))
        self.assertTrue(pior["suspeita"])
        self.assertFalse(r["chi2"]["passa"])

    def test_ponderado_mexe(self):
        rede = _rede_ensaio()
        a = rede["pontos"][0]
        a.update(estado="ponderado", e=a["e"] + 0.03, n=a["n"] - 0.03)
        pts = {p["nome"]: p for p in self._ajustar(rede)["pontos"]}
        self.assertLess(math.hypot(pts["A"]["e"] - 1000.0, pts["A"]["n"] - 1000.0), 0.01)
        self.assertEqual((pts["B"]["e"], pts["B"]["n"]), (1600.0, 1050.0))

    def test_irradiacao(self):
        pts = {p["nome"]: p for p in self._ajustar(_rede_ensaio())["pontos"]}
        self.assertFalse(pts["P6"]["verificado"])
        self.assertTrue(pts["P3"]["verificado"])
        self.assertAlmostEqual(pts["P6"]["e"], 1250.0, delta=1e-6)

    def test_zero_400(self):
        rede = _rede_ensaio(zero=True)
        self.assertGreater(rede["estacoes"][0]["leituras"][0]["hz"], 399.99)
        self._confere(self._ajustar(rede))

    def test_sem_datum(self):
        rede = _rede_ensaio()
        for p in rede["pontos"]:
            p["estado"] = "livre"
        with self.assertRaises(ValueError) as c:
            self._ajustar(rede)
        self.assertIn("fixos ou ponderados", str(c.exception))

    def test_nome_trocado(self):
        """Uma leitura com o nome de outro ponto (erro de campo): o ajuste converge e aponta-a."""
        rede = _rede_ensaio()
        _leit(rede, "S3", "P3")["ponto"] = "P1"
        r = self._ajustar(rede)
        o = [o for o in r["observacoes"] if (o["estacao"], o["ponto"]) == ("S3", "P1")]
        self.assertTrue(o and all(x["suspeita"] for x in o))

    def test_aproximadas_robustas(self):
        """A resseção e a orientação aproximadas ignoram uma leitura com o nome trocado."""
        import redes_ajuste as A
        rede = _rede_ensaio()
        _leit(rede, "S3", "P3")["ponto"] = "P1"
        c = A.aproximadas(rede["pontos"], A._reduzidas(rede["estacoes"], "grados"), 1.0)
        for n in ("S3", "P4", "S4", "P5"):
            self.assertLess(math.dist(c[n], VERDADE[n][:2]), 0.01, n)

    def test_irradiacao_consenso(self):
        """Um ponto visto de 3 estações em que a primeira leitura está errada (Hz com 5 gon a mais): a posição
        aproximada é a das 2 que concordam e a errada é a que fica fora do ajuste (ensaio P1, 105 → 2005)."""
        import redes_ajuste as A
        visadas = {k: list(v) for k, v in VISADAS.items()}
        visadas["S3"].append("P2")
        rede = _rede_ensaio(visadas)
        _leit(rede, "S1", "P2")["hz"] += 5.0
        r = A.ajustar(rede, None)
        self._confere(r["planimetria"], tol=1e-4, nomes=["P2"])
        fora = {(e, p) for e, p in r["planimetria"]["grosseiras"]}
        self.assertEqual(fora, {("S1", "P2")})

    def test_grosseira(self):
        """Uma leitura que não fecha por mais de 1 m fica fora do ajuste, à vista e com aviso."""
        import redes_ajuste as A
        rede = _rede_ensaio()
        _leit(rede, "S3", "P4")["ponto"] = "S1"
        r = A.ajustar(rede, None)
        self._confere(r["planimetria"])
        o = [o for o in r["planimetria"]["observacoes"] if (o["estacao"], o["ponto"]) == ("S3", "S1")]
        self.assertTrue(o and all(x["suspeita"] and x["grosseira"] for x in o))
        self.assertTrue(any("S3 → S1" in a for a in r["avisos"]))
        self.assertFalse([x for x in r["altimetria"]["observacoes"] if (x["estacao"], x["ponto"]) == ("S3", "S1")])

    def test_indeterminado(self):
        """Uma estação só com uma leitura (e aproximadas da caderneta) fica indeterminada: a mensagem diz qual."""
        rede = _rede_ensaio({"S1": ["A", "B", "C", "P1"], "S4": ["C"]})
        rede["pontos"].append({"nome": "S4", "e": 1350.2, "n": 1349.9, "h": None, "estado": "livre"})
        with self.assertRaises(ValueError) as c:
            self._ajustar(rede)
        self.assertIn("S4", str(c.exception))
        self.assertIn("não está determinada", str(c.exception))

    def test_leitura_a_si_propria(self):
        """Uma leitura ao próprio ponto da estação (engano de escrita) não rebenta o ajuste."""
        import redes_ajuste as A
        rede = _rede_ensaio()
        rede["estacoes"][0]["leituras"].append(dict(_leit(rede, "S1", "P1"), ponto="S1"))
        r = A.ajustar(rede, None)
        self._confere(r["planimetria"])
        self.assertTrue(any("S1 → S1" in a for a in r["avisos"]))

    def test_estacao_vazia(self):
        """Uma estação ainda sem leituras (acabada de criar) não impede o ajuste."""
        rede = _rede_ensaio()
        rede["estacoes"].append({"id": "E9", "ponto": "E9", "hi": 0, "leituras": []})
        self._confere(self._ajustar(rede))

    def test_desligada(self):
        rede = _rede_ensaio()
        l = _leit(rede, "S2", "P3")
        l["d"] += 0.05
        l["ligada"] = False
        r = self._ajustar(rede)
        self._confere(r)
        o = next(o for o in r["observacoes"] if (o["estacao"], o["ponto"], o["tipo"]) == ("S2", "P3", "distancia")
                 and not o["ligada"])
        self.assertFalse(o["suspeita"])
        self.assertAlmostEqual(o["residuo"], -0.05, delta=0.001)


def _visadas_p4():
    """O P4 visto de 3 estações (com 2 não se sabe qual das leituras está errada)."""
    v = {k: list(x) for k, x in VISADAS.items()}
    v["S2"].append("P4")
    return v


class RedesAltimetria(unittest.TestCase):
    def test_desnivel(self):
        import redes_ajuste as A
        z = A.para_rad(99.5, "grados")
        esperado = 100 * math.cos(z) + (1 - 0.13) * (100 * math.sin(z)) ** 2 / (2 * 6381000) + 1.5 - 1.6
        self.assertTrue(math.isclose(A.desnivel(100, z, 1.5, 1.6), esperado, abs_tol=1e-9))

    def test_altimetria_exata(self):
        import redes_ajuste as A
        rede = _rede_ensaio()
        r = A.ajustar_altimetria(rede["pontos"], rede["estacoes"], "grados", A.INSTRUMENTO, 0.13)
        pts = {p["nome"]: p for p in r["pontos"]}
        for n, (_, _, h) in VERDADE.items():
            self.assertAlmostEqual(pts[n]["h"], h, delta=1e-6, msg=n)

    def test_ajustar_completo(self):
        import redes_ajuste as A
        rede = _rede_ensaio()
        rede["fator"] = "auto"
        r = A.ajustar(rede, 3763)
        for k in ("data", "opcoes", "planimetria", "altimetria", "avisos", "suspeitas"):
            self.assertIn(k, r)
        self.assertNotEqual(r["opcoes"]["fator"]["total"], 1)
        rede["fator"] = 1
        self.assertEqual(A.ajustar(rede, 3763)["opcoes"]["fator"]["total"], 1)

    def test_prisma_trocado(self):
        """Altura do prisma mal escrita (2,00 em vez de 1,60): a suspeita traz a dica e há um aviso."""
        import redes_ajuste as A
        rede = _rede_ensaio(_visadas_p4())
        _leit(rede, "S3", "P4")["hp"] = 2.0
        r = A.ajustar(rede, None)
        s = [x for x in r["suspeitas"] if (x["estacao"], x["ponto"], x["tipo"]) == ("S3", "P4", "desnivel")]
        self.assertTrue(s and "1,60" in s[0].get("dica", ""), s)
        self.assertTrue(any("S3 → P4" in a and "prisma" in a and "1,60" in a and "2,00" in a for a in r["avisos"]))

    def test_sem_dica_prisma(self):
        """Um erro no zenital que não é uma diferença redonda de prisma não traz a dica."""
        import redes_ajuste as A
        rede = _rede_ensaio(_visadas_p4())
        l = _leit(rede, "S3", "P4")
        l["z"] = A.de_rad(math.acos(math.cos(A.para_rad(l["z"], "grados")) + 0.237 / l["d"]), "grados")
        r = A.ajustar(rede, None)
        s = [x for x in r["suspeitas"] if (x["estacao"], x["ponto"], x["tipo"]) == ("S3", "P4", "desnivel")]
        self.assertTrue(s)
        self.assertNotIn("dica", s[0])
        self.assertFalse(any("prisma" in a for a in r["avisos"]))

    def test_sem_cota(self):
        import redes_ajuste as A
        rede = _rede_ensaio()
        for p in rede["pontos"]:
            p["h"] = None
        r = A.ajustar(rede, 3763)
        self.assertIsNone(r["altimetria"])
        self.assertIn("Sem cota conhecida: a altimetria não foi ajustada.", r["avisos"])


FBK = """UNITS GRAD
UNITS METER
SCALE FACTOR 1.00000000
NEZ 1097 219603.27480000 -48737.25610000 55.70600000 ""
NEZ 1098 219567.96340000 -48630.64540000 52.67500000 ""
NE SS 110 219586.43100000 -48666.46300000 55.65700000 ""

!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!
! Station:110, Backsight:
STN 110 0.00000000 ""
  BS  NULL
  PRISM 1.60000000
  AD VA 1097 314.87060000 72.78800000  98.55770000 
  AD VA 1098 130.30640000 40.32200000  102.18270000 
  PRISM 2.00000000
  AD VA 2089 113.23420000 365.33200000  100.43280000 
  XYZ estranho
"""
PASTA_P1 = Path(os.environ.get("VERTICE_ENSAIO_POLIGONAL") or "/sem/ensaio")   # pasta com caderneta.fbk e coordenadas.txt
ORACULO_NOMES = {"1097": "a097", "1098": "a098", "1099": "a099", "1100": "a100", "1101": "a101", "1102": "a102",
                 "2083": "z083", "20842": "z084", "2085": "z085", "2086": "z086", "2087": "z087", "2088": "z88-2",
                 "2089": "z089", "2090": "z090", "20881": "z088", "2104": "z104"}


class RedesLer(unittest.TestCase):
    def test_fbk(self):
        import redes_ler as L
        r = L.ler_fbk(FBK)
        self.assertEqual(r["unidade"], "grados")
        self.assertEqual(r["fator"], 1.0)
        pts = {p["nome"]: p for p in r["pontos"]}
        self.assertEqual(pts["1097"]["estado"], "ponderado")
        self.assertEqual((pts["1097"]["e"], pts["1097"]["n"], pts["1097"]["h"]), (-48737.2561, 219603.2748, 55.706))
        self.assertEqual(pts["110"]["estado"], "livre")
        self.assertEqual(len(r["estacoes"]), 1)
        est = r["estacoes"][0]
        self.assertEqual((est["ponto"], est["hi"]), ("110", 0.0))
        self.assertEqual([l["hp"] for l in est["leituras"]], [1.6, 1.6, 2.0])
        l = est["leituras"][0]
        self.assertEqual((l["ponto"], l["hz"], l["d"], l["z"], l["tipo_d"]), ("1097", 314.8706, 72.788, 98.5577, "inclinada"))
        self.assertEqual(len(r["avisos"]), 1)

    def test_csv_iago(self):
        import redes_ler as L
        texto = ("ST_0001,0.000,2,Z01,211.1067,101.4793,218.092,1.600,\n"
                 "ST_0001,0.000,3,Z02,229.8703,109.9581,50.669,1.600,\n"
                 "ST_0002,0.000,0002,Z05,283.2826,101.9975,68.189,1.600,\n")
        linhas = L.separar(texto)
        col = L.adivinhar_colunas(linhas)
        self.assertEqual(col, {"estacao": 0, "hi": 1, "ponto": 3, "hz": 4, "z": 5, "d": 6, "hp": 7})
        r = L.ler_csv_obs(texto, col)
        self.assertEqual([e["ponto"] for e in r["estacoes"]], ["ST_0001", "ST_0002"])
        self.assertEqual(r["estacoes"][0]["leituras"][1]["hz"], 229.8703)
        self.assertEqual(r["estacoes"][0]["leituras"][0]["hp"], 1.6)

    def test_csv_cabecalho_pontoevirgula(self):
        import redes_ler as L
        texto = "Est;Pt;Hz;V;SD;Hp\nE1;A;10,5000;100,0000;25,123;1,600\nE1;B;110,0000;99,0000;30,000;1,600\nlixo;;;\n"
        linhas = L.separar(texto)
        col = L.adivinhar_colunas(linhas)
        self.assertEqual(col["hz"], 2)
        r = L.ler_csv_obs(texto, col)
        self.assertEqual(len(r["estacoes"][0]["leituras"]), 2)
        self.assertEqual(r["estacoes"][0]["leituras"][0]["d"], 25.123)
        self.assertEqual(len(r["avisos"]), 1)

    @unittest.skipUnless(PASTA_P1.is_dir(), "sem a pasta da poligonal P1")
    def test_ensaio_bloco5(self):
        """Só lê: caderneta caderneta.fbk do Civil 3D e as coordenadas entregues (coordenadas.txt)."""
        import redes_ajuste as A
        import redes_ler as L
        r = L.ler_fbk((PASTA_P1 / "caderneta.fbk").read_text("latin-1"))
        for p in r["pontos"]:
            if p["estado"] == "ponderado":
                p["estado"] = "fixo"
        rede = {"unidade": r["unidade"], "fator": 1, "k": 0.13, "instrumento": {}, "pontos": r["pontos"],
                "estacoes": r["estacoes"]}
        aj = A.ajustar(rede, 3763)
        plan = {p["nome"]: p for p in aj["planimetria"]["pontos"]}
        alt = {p["nome"]: p for p in (aj["altimetria"] or {}).get("pontos", [])}
        oraculo = {}
        for linha in (PASTA_P1 / "coordenadas.txt").read_text("latin-1").splitlines():
            c = linha.split(",")
            if len(c) >= 4:
                oraculo[c[0]] = tuple(float(x) for x in c[1:4])
        pior = 0.0
        for nome, ref in ORACULO_NOMES.items():
            e, n, h = oraculo[ref]
            de, dn = plan[nome]["e"] - e, plan[nome]["n"] - n
            dh = alt[nome]["h"] - h if nome in alt else float("nan")
            pior = max(pior, abs(de), abs(dn), abs(dh) if dh == dh else 0)
            print(f"   {nome:>6} → {ref:<6} ΔE {de:+.4f}  ΔN {dn:+.4f}  Δh {dh:+.4f}")
            self.assertLess(abs(de), 0.03, nome)
            self.assertLess(abs(dn), 0.03, nome)
            self.assertLess(abs(dh), 0.06, nome)          # 111 → 210 tem o prisma errado (1,60 em vez de 2,20)
        self.assertEqual(aj["planimetria"]["grosseiras"], [["112", "2090"], ["118", "2088"]])   # nomes trocados
        pior_h = max((o for o in aj["altimetria"]["observacoes"] if o["w"] is not None), key=lambda o: abs(o["w"]))
        self.assertEqual((pior_h["estacao"], pior_h["ponto"]), ("111", "210"))
        self.assertTrue(any(a.startswith("111 → 210") and "2,20" in a for a in aj["avisos"]), aj["avisos"])
        print(f"   σ₀ planimetria {aj['planimetria']['sigma0']:.3f}, altimetria {aj['altimetria']['sigma0']:.3f}; "
              f"maior desvio {pior:.4f} m; suspeitas {len(aj['suspeitas'])}")


class RedesTestarFixos(unittest.TestCase):
    def test_sem_erros(self):
        """Rede exata: soltar cada fixo não o mexe e nenhum fica marcado."""
        import redes_ajuste as A
        res = A.testar_fixos(_rede_ensaio(), None)
        self.assertEqual(sorted(x["nome"] for x in res["pontos"]), ["A", "B", "C"])
        for x in res["pontos"]:
            self.assertLess(math.hypot(x["de"], x["dn"]), 1e-4, x["nome"])
            self.assertLess(abs(x["dh"]), 1e-4, x["nome"])
            self.assertFalse(x["nao_encaixa"], x["nome"])

    def test_fixo_errado(self):
        """O C com 10 cm a mais em E: é o primeiro da lista, mexe-se ~ -10 cm e não encaixa."""
        import redes_ajuste as A
        rede = _rede_ensaio(conhecidos=("A", "B", "C", "S1"))
        c = next(p for p in rede["pontos"] if p["nome"] == "C")
        c["e"] += 0.10
        res = A.testar_fixos(rede, None)
        pior = res["pontos"][0]
        self.assertEqual(pior["nome"], "C")
        self.assertAlmostEqual(pior["de"], -0.10, delta=0.005)
        self.assertAlmostEqual(pior["dn"], 0.0, delta=0.005)
        self.assertTrue(pior["nao_encaixa"])
        self.assertEqual([x["nome"] for x in res["pontos"] if x["nao_encaixa"]], ["C"])
        self.assertLess(pior["sigma0"], res["sigma0"])
        self.assertTrue(any("C" in a for a in res["avisos"]))

    def test_sem_datum(self):
        """Com um só fixo e sem mais nada, soltá-lo deixa a rede sem datum: fica o erro nesse ponto."""
        import redes_ajuste as A
        rede = _rede_ensaio(conhecidos=("A", "B"))
        rede["pontos"] = rede["pontos"][:1] + [dict(rede["pontos"][1], estado="ponderado")]
        res = A.testar_fixos(rede, None)
        self.assertEqual(len(res["pontos"]), 2)
        self.assertTrue(all(("erro" in x) or ("de" in x) for x in res["pontos"]))

    def test_rota(self):
        import redes
        pid = AMB.projeto("ensaio_redes_testar_fixos", epsg=3763)
        cod, r = redes.tratar_post("/api/redes/rede", {"projeto": pid, "rede": _rede_ensaio()})
        cod, t = redes.tratar_post("/api/redes/testar_fixos", {"projeto": pid, "id": r["rede"]["id"]})
        self.assertEqual(cod, 200, t)
        self.assertEqual(len(t["pontos"]), 3)


AJ_COMP = [{"nome": "A", "e": 1000.0, "n": 1000.0, "h": 50.0, "estado": "fixo"},
           {"nome": "P1", "e": 1200.0, "n": 1050.0, "h": 51.0, "estado": "livre"},
           {"nome": "P2", "e": 1250.0, "n": 1250.0, "h": None, "estado": "livre"},
           {"nome": "S1", "e": 1100.0, "n": 1150.0, "h": 52.0, "estado": "livre"}]


class RedesComparar(unittest.TestCase):
    def _c(self, texto):
        import redes_ler
        return redes_ler.comparar_coordenadas(AJ_COMP, texto)

    def test_pelo_nome(self):
        """Δ = Vértice − ficheiro; nomes sem distinguir maiúsculas; o resumo dá o máximo e a média."""
        r = self._c("a,1000.000,1000.000,50.000,\np1,1199.990,1050.020,51.005,\nP2,1250.0,1250.0,54.0\n")
        x = {p["nome"]: p for p in r["pontos"]}
        self.assertEqual(x["P1"]["outro"], "p1")
        self.assertEqual(x["P1"]["como"], "nome")
        self.assertAlmostEqual(x["P1"]["de"], 0.010, places=6)
        self.assertAlmostEqual(x["P1"]["dn"], -0.020, places=6)
        self.assertAlmostEqual(x["P1"]["dh"], -0.005, places=6)
        self.assertIsNone(x["P2"]["dh"])                     # o Vértice não tem cota do P2
        self.assertEqual(r["sem_par"], ["S1"])
        self.assertAlmostEqual(r["resumo"]["max_plan"], math.hypot(0.01, 0.02), places=6)
        self.assertEqual(r["resumo"]["n"], 2)                 # os fixos não entram no resumo
        self.assertFalse(r["trocadas"])

    def test_pela_proximidade(self):
        """Nomes diferentes (os entregues): emparelha pelo mais perto a menos de 0,5 m."""
        r = self._c("Z01;1200,004;1050,000;51,000\nZ02;1100,0;1150,3;52,0\nlonge;5000;5000;0\n")
        x = {p["nome"]: p for p in r["pontos"]}
        self.assertEqual((x["P1"]["outro"], x["P1"]["como"]), ("Z01", "perto"))
        self.assertAlmostEqual(x["P1"]["de"], -0.004, places=6)
        self.assertEqual(x["S1"]["outro"], "Z02")
        self.assertEqual(r["ficheiro_sem_par"], 1)

    def test_ne_trocadas_e_espacos(self):
        """Ficheiro do Civil 3D (N antes de E, separado por espaços, com cabeçalho): troca sozinho e diz."""
        r = self._c(" Point   Northing   Easting   Elevation\n    P1   1050.010   1200.000   51.000\n"
                    "    S1   1150.000   1100.000   52.000\n    S1   0.006   0.002   0.001\n")
        self.assertTrue(r["trocadas"])
        x = {p["nome"]: p for p in r["pontos"]}
        self.assertAlmostEqual(x["P1"]["dn"], -0.010, places=6)
        self.assertAlmostEqual(x["S1"]["de"], 0.0, places=6)    # a 2.ª linha do S1 (σ) não conta
        self.assertTrue(any("trocad" in a for a in r["avisos"]))

    def test_mesmo_nome_longe(self):
        """O mesmo nome a 150 m é outro ponto: não emparelha pelo nome, vai pela proximidade e avisa."""
        r = self._c("P1,1350.000,1050.000,51.0\nX,1200.002,1050.000,51.0\n")
        x = {p["nome"]: p for p in r["pontos"]}
        self.assertEqual((x["P1"]["outro"], x["P1"]["como"]), ("X", "perto"))
        self.assertTrue(any("P1 (150,0 m)" in a for a in r["avisos"]), r["avisos"])

    def test_nome_no_fim(self):
        """Exportação da estação (n.º, E, N, h, nome): usa a coluna dos nomes que mais acerta."""
        r = self._c("1009,1200.000,1050.000,51.000,P1\n1010,1100.000,1150.000,52.000,S1\n")
        x = {p["nome"]: p for p in r["pontos"]}
        self.assertEqual((x["P1"]["outro"], x["P1"]["como"]), ("P1", "nome"))

    def test_vazio(self):
        import redes_ler
        with self.assertRaises(ValueError):
            redes_ler.comparar_coordenadas(AJ_COMP, "nada aqui\n")

    def test_rota(self):
        import tempfile
        import redes
        pid = AMB.projeto("ensaio_redes_comparar", epsg=3763)
        cod, r = redes.tratar_post("/api/redes/rede", {"projeto": pid, "rede": _rede_ensaio()})
        rid = r["rede"]["id"]
        f = Path(tempfile.mkdtemp(dir=AMB.tmp)) / "entregues.txt"
        f.write_text("p1,1200.010,1050.000,51.000\n", "utf-8")
        cod, x = redes.tratar_post("/api/redes/comparar", {"projeto": pid, "id": rid, "caminho": str(f)})
        self.assertEqual(cod, 400, x)                          # ainda não ajustada
        redes.tratar_post("/api/redes/ajustar", {"projeto": pid, "id": rid})
        cod, x = redes.tratar_post("/api/redes/comparar", {"projeto": pid, "id": rid, "caminho": str(f)})
        self.assertEqual(cod, 200, x)
        self.assertEqual(x["ficheiro"], str(f))
        p1 = next(p for p in x["pontos"] if p["nome"] == "P1")
        self.assertAlmostEqual(p1["de"], -0.010, places=4)


class RedesServidor(unittest.TestCase):
    def _projeto(self, nome):
        return AMB.projeto(nome, epsg=3763)

    def _criar(self, pid, rede=None):
        import redes
        cod, r = redes.tratar_post("/api/redes/rede", {"projeto": pid, "rede": rede or _rede_ensaio()})
        self.assertEqual(cod, 200, r)
        return r["rede"]

    def test_criar_ajustar(self):
        import json
        import projeto_dados
        import redes
        pid = self._projeto("ensaio_redes_ajustar")
        rede = self._criar(pid)
        cod, r = redes.tratar_post("/api/redes/ajustar", {"projeto": pid, "id": rede["id"]})
        self.assertEqual(cod, 200, r)
        self.assertIsNotNone(r["rede"]["ajuste"]["planimetria"]["sigma0"])
        d = json.loads((projeto_dados.pasta(pid) / "redes" / "redes.json").read_text("utf-8"))
        self.assertEqual(d["redes"][0]["ajuste"]["opcoes"]["unidade"], "grados")
        cod, e = redes.tratar_get("/api/redes/estado", {"projeto": pid})
        self.assertEqual((cod, e["epsg"], len(e["redes"])), (200, 3763, 1))

    def test_importar_fbk(self):
        import tempfile
        import redes
        pid = self._projeto("ensaio_redes_fbk")
        f = Path(tempfile.mkdtemp(dir=AMB.tmp)) / "bloco.fbk"
        f.write_text(FBK, "latin-1")
        cod, r = redes.tratar_post("/api/redes/importar_fbk", {"projeto": pid, "caminho": str(f)})
        self.assertEqual(cod, 200, r)
        self.assertEqual(r["rede"]["nome"], "bloco")
        self.assertEqual(len(r["rede"]["estacoes"]), 1)
        self.assertEqual(r["rede"]["fator"], 1.0)
        self.assertEqual(len(r["avisos"]), 1)

    def test_csv_duas_fases(self):
        import tempfile
        import redes
        pid = self._projeto("ensaio_redes_csv")
        rede = self._criar(pid)
        f = Path(tempfile.mkdtemp(dir=AMB.tmp)) / "obs.txt"
        f.write_text("ST_0001,0.000,2,Z01,211.1067,101.4793,218.092,1.600,\nST_0002,0.000,3,Z02,229.8703,109.9581,50.669,1.600,\n", "ascii")
        cod, r = redes.tratar_post("/api/redes/ler_csv", {"projeto": pid, "caminho": str(f)})
        self.assertEqual(cod, 200, r)
        self.assertEqual(r["colunas"]["hz"], 4)
        cod, r = redes.tratar_post("/api/redes/importar_csv", {"projeto": pid, "id": rede["id"], "caminho": str(f),
                                                              "colunas": r["colunas"], "tipo_d": "inclinada"})
        self.assertEqual(cod, 200, r)
        self.assertEqual(len(r["rede"]["estacoes"]), 6)

    def test_congelar(self):
        import redes
        pid = self._projeto("ensaio_redes_congelar")
        rede = self._criar(pid)
        redes.tratar_post("/api/redes/ajustar", {"projeto": pid, "id": rede["id"]})
        cod, r = redes.tratar_post("/api/redes/congelar", {"projeto": pid, "id": rede["id"], "pontos": ["P1", "P2"]})
        self.assertEqual(cod, 200, r)
        pts = {p["nome"]: p for p in r["rede"]["pontos"]}
        self.assertTrue(pts["P1"]["congelado"])
        self.assertEqual(pts["P1"]["estado"], "fixo")
        self.assertAlmostEqual(pts["P1"]["e"], 1200.0, delta=1e-6)
        rede = r["rede"]
        next(p for p in rede["pontos"] if p["nome"] == "P1")["e"] += 0.1
        cod, r = redes.tratar_post("/api/redes/rede", {"projeto": pid, "rede": rede})
        self.assertEqual(cod, 400)
        self.assertIn("congelado", r["erro"])
        rede["pontos"] = [p for p in rede["pontos"] if p["nome"] != "P2"]
        self.assertEqual(redes.tratar_post("/api/redes/rede", {"projeto": pid, "rede": rede})[0], 400)
        cod, r = redes.tratar_post("/api/redes/congelar", {"projeto": pid, "id": rede["id"], "pontos": ["P1"],
                                                          "descongelar": True})
        self.assertEqual(cod, 200, r)
        p1 = next(p for p in r["rede"]["pontos"] if p["nome"] == "P1")
        self.assertEqual((p1.get("congelado"), p1["estado"]), (False, "ponderado"))

    def test_exportar(self):
        import redes
        pid = self._projeto("ensaio_redes_exportar")
        rede = self._criar(pid)
        redes.tratar_post("/api/redes/ajustar", {"projeto": pid, "id": rede["id"]})
        cod, r = redes.tratar_post("/api/redes/exportar", {"projeto": pid, "id": rede["id"], "formato": "csv", "sigmas": True})
        self.assertEqual(cod, 200, r)
        linhas = Path(r["ficheiro"]).read_text("utf-8").splitlines()
        p1 = next(l for l in linhas if l.startswith("P1;"))
        self.assertEqual(len(p1.split(";")), 7)
        self.assertEqual(p1.split(";")[1], "1200.000")          # ficheiro de troca: ponto decimal, também no CSV
        cod, r = redes.tratar_post("/api/redes/exportar", {"projeto": pid, "id": rede["id"], "formato": "txt", "sigmas": False})
        p1 = next(l for l in Path(r["ficheiro"]).read_text("utf-8").splitlines() if l.startswith("P1,"))
        self.assertEqual(p1.split(",")[1], "1200.000")

    def test_enviar_pontos(self):
        import projeto_dados
        import redes
        pid = self._projeto("ensaio_redes_enviar")
        rede = self._criar(pid)
        redes.tratar_post("/api/redes/ajustar", {"projeto": pid, "id": rede["id"]})
        cod, r = redes.tratar_post("/api/redes/enviar_pontos", {"projeto": pid, "id": rede["id"]})
        self.assertEqual(cod, 200, r)
        pts = {str(p["num"]): p for p in projeto_dados.ler_pontos(pid)["pontos"]}
        self.assertEqual(pts["P6"]["desc"], "irradiação")
        self.assertEqual(pts["P3"]["desc"], "vértice")
        self.assertAlmostEqual(pts["P3"]["z"], 54.0, delta=1e-6)
        cod, r = redes.tratar_post("/api/redes/enviar_pontos", {"projeto": pid, "id": rede["id"]})
        self.assertTrue(r.get("repetidos"))

    def test_sem_datum_400(self):
        import redes
        pid = self._projeto("ensaio_redes_datum")
        rede = _rede_ensaio()
        for p in rede["pontos"]:
            p["estado"] = "livre"
        rede = self._criar(pid, rede)
        cod, r = redes.tratar_post("/api/redes/ajustar", {"projeto": pid, "id": rede["id"]})
        self.assertEqual(cod, 400)
        self.assertIn("fixos ou ponderados", r["erro"])

    def test_rota_servidor(self):
        import json
        import threading
        import urllib.request
        import servidor
        pid = self._projeto("ensaio_redes_rota")
        s, porta = servidor.criar_servidor(8190)
        threading.Thread(target=s.serve_forever, daemon=True).start()
        try:
            with urllib.request.urlopen(f"http://localhost:{porta}/api/redes/estado?projeto={pid}") as r:
                self.assertEqual(json.loads(r.read())["redes"], [])
        finally:
            s.shutdown()
            s.server_close()


class RedesRelatorio(unittest.TestCase):
    def test_relatorio(self):
        import redes
        import redes_ajuste as A
        import redes_relatorio as RR
        rede = _rede_ensaio()
        _leit(rede, "S2", "P3")["d"] += 0.05
        rede["ajuste"] = A.ajustar(rede, 3763)
        h = RR.html(rede, {"nome": "Ensaio", "epsg": 3763})
        self.assertIn("σ₀", h)
        self.assertIn("<svg", h)
        self.assertIn("Fixo", h)
        for n in VERDADE:
            self.assertIn(f">{n}<", h, n)
        self.assertRegex(h, r"<tr class='suspeita'><td>S2</td><td>P3</td><td>Distância")
        pid = AMB.projeto("ensaio_redes_relatorio", epsg=3763)
        cod, r = redes.tratar_post("/api/redes/rede", {"projeto": pid, "rede": _rede_ensaio()})
        rid = r["rede"]["id"]
        cod, r = redes.tratar_post("/api/redes/relatorio", {"projeto": pid, "id": rid, "abrir": False})
        self.assertEqual(cod, 400)
        self.assertEqual(r["erro"], "Ajuste a rede primeiro.")
        redes.tratar_post("/api/redes/ajustar", {"projeto": pid, "id": rid})
        cod, r = redes.tratar_post("/api/redes/relatorio", {"projeto": pid, "id": rid, "abrir": False})
        self.assertEqual(cod, 200, r)
        self.assertTrue(Path(r["ficheiro"]).is_file())

if __name__ == "__main__":
    unittest.main()
