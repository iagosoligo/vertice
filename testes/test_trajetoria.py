"""Testes da correção da trajetória SLAM (Registo › Trajetória): o motor (trajetoria_calc.py), o servidor
(trajetoria.py) e o relatório. Um ensaio sintético: uma volta de 400 s com deriva conhecida (~11 cm no fim)."""
import math
import sys
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import ambiente  # noqa: E402

AMB = None


def setUpModule():
    global AMB
    AMB = ambiente.Ambiente()


def tearDownModule():
    AMB.fechar()


RUMO0 = math.radians(37.0)
T0 = np.array([-24000.0, 209000.0, 50.0])
DERIVA = np.array([0.0003, -0.0002, 0.00005])           # m/s: ~11 cm em 400 s
DURACAO = 400.0


def caminho_local(t):
    """O scanner dá a volta a um retângulo de 120 × 60 m em 400 s (coordenadas locais do SLAM)."""
    t = np.asarray(t, float)
    s = (t / DURACAO) * 360.0                             # metros de caminho
    x = np.where(s < 120, s, np.where(s < 180, 120, np.where(s < 300, 120 - (s - 180), 0)))
    y = np.where(s < 120, 0, np.where(s < 180, s - 120, np.where(s < 300, 60, 60 - (s - 300))))
    return np.column_stack([x + 5.0, y + 5.0, np.full_like(x, 1.5)])


def M0():
    c, s = math.cos(RUMO0), math.sin(RUMO0)
    M = np.eye(4)
    M[:3, :3] = [[c, -s, 0], [s, c, 0], [0, 0, 1]]
    M[:3, 3] = T0
    return M


def verdade(local, t):
    """Coordenadas certas (PT-TM06) de pontos locais vistos no instante t."""
    local, t = np.atleast_2d(local), np.atleast_1d(t)
    return local @ M0()[:3, :3].T + T0 + t[:, None] * DERIVA


def local_de(absoluto, t):
    """Onde aparece na nuvem (local) um ponto certo visto no instante t."""
    R = M0()[:3, :3]
    return (np.atleast_2d(absoluto) - T0 - np.atleast_1d(t)[:, None] * DERIVA) @ R


def alvo(t, lado=3.0, z=1.0):
    """Um alvo a `lado` metros à esquerda do caminho no instante t: (absoluto certo, local na nuvem)."""
    p, q = caminho_local([t])[0], caminho_local([t + 1])[0]
    d = (q - p)[:2] / max(np.linalg.norm((q - p)[:2]), 1e-9)
    loc = p + np.array([-d[1] * lado, d[0] * lado, z - 1.5])
    ab = verdade(loc, t)[0]
    return ab, loc


def sintetico(n=40000, semente=3):
    """Nuvem (local, t) com paredes a 2–8 m do caminho e as observações do ensaio."""
    rng = np.random.default_rng(semente)
    t = np.sort(rng.uniform(0, DURACAO, n))
    p = caminho_local(t)
    q = caminho_local(np.minimum(t + 1, DURACAO + 1))
    d = (q - p)[:, :2]
    d /= np.maximum(np.linalg.norm(d, axis=1), 1e-9)[:, None]
    lado = rng.choice([-1, 1], n) * rng.uniform(2, 8, n)
    xyz = p + np.column_stack([-d[:, 1] * lado, d[:, 0] * lado, rng.uniform(-1.5, 2.5, n)])
    obs = []
    for nome, tt, papel in (("A1", 20, "apoio"), ("A2", 140, "apoio"), ("A3", 260, "apoio"), ("A4", 380, "apoio"),
                            ("V1", 80, "verificacao"), ("V2", 320, "verificacao")):
        ab, loc = alvo(tt)
        obs.append({"nome": nome, "local": loc.tolist(), "absoluto": ab.tolist(), "t": float(tt), "papel": papel})
    return xyz, t, obs


def caminho(t=None):
    t = np.linspace(0, DURACAO, 201) if t is None else t
    return {"t": t, "xyz": caminho_local(t)}


class Motor(unittest.TestCase):
    """trajetoria_calc.py: encaixe rígido, deriva no tempo, passagens e correção."""

    def test_encaixe_rigido(self):
        import trajetoria_calc as TC
        locs = np.array([[0, 0, 0], [50, 3, 1], [20, 40, 2], [90, 60, -1]], float)
        abss = locs @ M0()[:3, :3].T + T0
        for modo in ("rumo", "rigido"):
            M = TC.encaixe_rigido(locs, abss, modo)
            self.assertLess(np.abs(locs @ M[:3, :3].T + M[:3, 3] - abss).max(), 0.001, modo)
        with self.assertRaises(ValueError):
            TC.encaixe_rigido(locs[:1], abss[:1], "rumo")

    def test_deriva(self):
        import trajetoria_calc as TC
        _, _, obs = sintetico(n=10)
        r = TC.ajustar_trajetoria(obs, caminho())
        antes = [math.hypot(*x["antes"][:2]) for x in r["residuos"] if x["papel"] == "verificacao"]
        self.assertGreater(max(antes), 0.03, r["residuos"])
        self.assertLess(r["emq_verificacao"], 0.01, r["residuos"])
        self.assertLess(r["emq_apoio"], 0.01, r["residuos"])
        self.assertTrue(r["nos_t"])

    def test_passagens_e_fecho(self):
        import trajetoria_calc as TC
        xyz, t, obs = sintetico(n=2000)
        ab, l1 = alvo(5.0)
        l2 = local_de(ab, 395.0)[0]
        rng = np.random.default_rng(1)
        perto = [(l1, 5.0), (l2, 395.0)]
        extra = np.vstack([c + rng.normal(0, 0.03, (60, 3)) for c, _ in perto])
        te = np.concatenate([np.full(60, tt) + rng.uniform(-1, 1, 60) for _, tt in perto])
        ps = TC.passagens(np.vstack([xyz, extra]), np.concatenate([t, te]), l1.tolist())
        self.assertEqual(len(ps), 2, ps)
        self.assertAlmostEqual(ps[0]["t"], 5.0, delta=1.5)
        self.assertAlmostEqual(ps[1]["t"], 395.0, delta=1.5)
        obs += [{"nome": "F", "local": l1.tolist(), "absoluto": ab.tolist(), "t": 5.0, "papel": "apoio"},
                {"nome": "F", "local": l2.tolist(), "absoluto": ab.tolist(), "t": 395.0, "papel": "apoio"}]
        r = TC.ajustar_trajetoria(obs, caminho())
        for x in r["residuos"]:
            if x["nome"] == "F":
                self.assertLess(np.linalg.norm(x["depois"]), 0.01, x)

    def test_passagens_fracas(self):
        import trajetoria_calc as TC
        rng = np.random.default_rng(3)
        c = np.array([10.0, 20.0, 1.0])
        forte = c + rng.normal(0, 0.05, (3000, 3))
        fraca = c + rng.normal(0, 0.1, (4, 3))          # 4 pontos soltos, vistos de longe
        media = c + rng.normal(0, 0.05, (80, 3))
        xyz = np.vstack([forte, fraca, media])
        t = np.concatenate([np.full(3000, 100.0), np.full(4, 300.0), np.full(80, 500.0)])
        ps = TC.passagens(xyz, t, c.tolist())
        self.assertEqual([p["fraca"] for p in ps], [False, True, False], ps)

    def test_erro_grosseiro(self):
        import trajetoria_calc as TC
        _, _, obs = sintetico(n=10)
        ab, loc = alvo(200.0)
        obs.append({"nome": "MAU", "local": loc.tolist(), "absoluto": (ab + [1.0, 0, 0]).tolist(), "t": 200.0, "papel": "apoio"})
        r = TC.ajustar_trajetoria(obs, caminho())
        self.assertTrue(any("MAU" in a for a in r["avisos"]), r["avisos"])
        self.assertLess(r["emq_verificacao"], 0.02, r["residuos"])

    def test_poucos_pontos(self):
        import trajetoria_calc as TC
        _, _, obs = sintetico(n=10)
        r = TC.ajustar_trajetoria([o for o in obs if o["nome"] in ("A1", "A4", "V1")], caminho())
        self.assertEqual(r["nos_t"], [])
        self.assertTrue(any("pelo menos 3 pontos de apoio" in a for a in r["avisos"]), r["avisos"])

    def test_rumo_auto(self):
        import trajetoria_calc as TC
        _, _, obs = sintetico(n=10)
        r = TC.ajustar_trajetoria(obs, caminho(), opcoes={"rumo_tempo": "auto"})
        self.assertIsNone(r["theta"])
        self.assertTrue(any("rumo ao longo do tempo" in a for a in r["avisos"]), r["avisos"])

    def test_corrigir(self):
        import trajetoria_calc as TC
        xyz, t, obs = sintetico(n=20000)
        r = TC.ajustar_trajetoria(obs, caminho())
        dentro = (t >= 20) & (t <= 380)
        c = TC.corrigir(xyz[dentro], t[dentro], r, caminho())
        erro = np.linalg.norm(c - verdade(xyz[dentro], t[dentro]), axis=1)
        self.assertLess(erro.max(), 0.01, erro.max())



# ---------------------------------------------------------------- correção pelo espaço (SLAM que fechou o percurso)
def deformacao(P):
    """Deformação suave de conjunto (~10 cm de um lado ao outro), igual para o mesmo sítio em qualquer instante."""
    e, n = (P[:, 0] - T0[0]) / 100.0, (P[:, 1] - T0[1]) / 100.0
    return np.column_stack([0.08 * np.sin(math.pi * e), 0.06 * n ** 2, 0.03 * e])


def mundo(semente=5):
    """Chão (z = T0.z) e paredes num quadrado de 100 m, com dois instantes por sítio (duas passagens)."""
    rng = np.random.default_rng(semente)
    chao = np.column_stack([rng.uniform(0, 100, 30000), rng.uniform(0, 100, 30000), np.zeros(30000)])
    paredes = []
    for x in (5.0, 50.0, 95.0):
        paredes.append(np.column_stack([np.full(6000, x), rng.uniform(0, 100, 6000), rng.uniform(0, 4, 6000)]))
    for y in (5.0, 50.0, 95.0):
        paredes.append(np.column_stack([rng.uniform(0, 100, 6000), np.full(6000, y), rng.uniform(0, 4, 6000)]))
    P = np.vstack([chao, *paredes]) + T0
    t = np.where(rng.random(len(P)) < 0.5, 50.0, 300.0) + rng.uniform(0, 20, len(P))
    return P, t


def para_local(Q):
    M = M0()
    return (Q - M[:3, 3]) @ M[:3, :3]


class Espaco(unittest.TestCase):
    """trajetoria_espaco.py: encaixe + campo D(E, N) pelos apoios e pelas ligações a uma referência."""

    def setUp(self):
        self.P, self.t = mundo()
        self.local = para_local(self.P + deformacao(self.P))

    def _obs(self, sitios, papel="apoio"):
        out = []
        for i, (e, n) in enumerate(sitios):
            A = T0 + np.array([e, n, 0.0])
            out.append({"nome": f"{papel[0].upper()}{i}", "absoluto": A.tolist(),
                        "local": para_local((A + deformacao(A[None])[0])[None])[0].tolist(), "t": 0.0, "papel": papel})
        return out

    def test_apoios(self):
        import trajetoria_espaco as TE
        obs = self._obs([(10, 10), (90, 10), (50, 50), (10, 90), (90, 90), (50, 15), (15, 50)])
        obs += self._obs([(70, 70), (30, 30)], "verificacao")
        m = TE.ajustar_espaco(obs, modo="rigido", limites=(T0[0], T0[1], T0[0] + 100, T0[1] + 100))
        self.assertEqual(m["tipo"], "espaco")
        self.assertLess(m["emq_apoio"], 0.015, m["residuos"])
        antes = max(np.linalg.norm(r["antes"]) for r in m["residuos"] if r["papel"] == "verificacao")
        self.assertLess(m["emq_verificacao"], antes)
        self.assertGreater(m["maior_correcao"], 0.01)

    def test_mesmo_sitio_mesma_correcao(self):
        import trajetoria_calc as TC
        import trajetoria_espaco as TE
        obs = self._obs([(10, 10), (90, 10), (50, 50), (10, 90), (90, 90)])
        m = TE.ajustar_espaco(obs, modo="rigido")
        x = np.repeat(np.array([[3.0, 4.0, 1.0]]), 2, axis=0)
        c = TC.corrigir(x, np.array([10.0, 390.0]), m, None)          # o tempo não conta
        self.assertLess(np.linalg.norm(c[0] - c[1]), 1e-9)

    def test_ligacoes_a_uma_referencia(self):
        import trajetoria_espaco as TE
        obs = self._obs([(10, 10), (90, 10), (50, 50)])                 # poucos apoios: as ligações seguram o resto
        obs += self._obs([(85, 85), (15, 80)], "verificacao")
        so = TE.ajustar_espaco(obs, modo="rigido")
        M = np.asarray(so["M"], float)
        i = TE.rarear(self.local, passo=2.0, maximo=6000)
        idx, c, n = TE.planos(self.P, TE._aplicar(M, self.local[i]), raio=0.5)
        self.assertGreater(len(idx), 1000)
        lig = {"local": self.local[i][idx], "c": c, "n": n}
        m = TE.ajustar_espaco(obs, lig, modo="rigido", limites=(T0[0], T0[1], T0[0] + 100, T0[1] + 100))
        self.assertLess(m["ligacoes"]["depois_p90"], m["ligacoes"]["antes_p90"] / 2, m["ligacoes"])
        self.assertLess(m["emq_verificacao"], 0.015, [r for r in m["residuos"] if r["papel"] == "verificacao"])
        self.assertLess(m["emq_verificacao"], so["emq_verificacao"])

    def test_fator_confianca(self):
        import trajetoria_espaco as TE
        c = [[0, 10, 5], [0, 40, 0], [0, 80, 0]]
        f = TE.fator_confianca(c, [[0, 0, 0]])
        self.assertTrue(np.allclose(f, [1.0, 4.0, 16.0]), f)               # até 20 m: 1; depois (d/20)², só na planta
        self.assertTrue(np.allclose(TE.fator_confianca(c, None), 1.0))   # referência sem alvos conhecidos: confia-se

    def test_referencia_errada_longe_dos_alvos(self):
        import trajetoria_espaco as TE
        obs = self._obs([(10, 10), (90, 10), (50, 50), (10, 90), (90, 90)])
        M = np.asarray(TE.ajustar_espaco(obs, modo="rigido")["M"], float)
        ref = self.P.copy()
        ref[ref[:, 0] > T0[0] + 60, 1] += 0.10                            # a referência, longe dos alvos dela, 10 cm ao lado
        i = TE.rarear(self.local, passo=2.0, maximo=6000)
        idx, c, n = TE.planos(ref, TE._aplicar(M, self.local[i]), raio=0.5)
        lig = {"local": self.local[i][idx], "c": c, "n": n}
        limites = (T0[0], T0[1], T0[0] + 100, T0[1] + 100)
        cego = TE.ajustar_espaco(obs, lig, modo="rigido", limites=limites)
        alvos_ref = [T0 + [10, 10, 0], T0 + [20, 50, 0], T0 + [10, 90, 0]]  # os alvos da referência: todos a oeste
        m = TE.ajustar_espaco(obs, {**lig, "fator": TE.fator_confianca(c, alvos_ref)}, modo="rigido", limites=limites)
        self.assertLess(m["emq_apoio"], 0.02, m["residuos"])               # a leste mandam os alvos desta leitura
        self.assertLess(m["emq_apoio"], cego["emq_apoio"] * 0.6, (m["emq_apoio"], cego["emq_apoio"]))

    def test_coerencia(self):
        import trajetoria_espaco as TE
        rng = np.random.default_rng(1)                                   # um canto (chão + 2 paredes), denso
        P = np.vstack([np.column_stack([rng.uniform(0, 10, 40000), rng.uniform(0, 10, 40000), np.zeros(40000)]),
                       np.column_stack([np.zeros(20000), rng.uniform(0, 10, 20000), rng.uniform(0, 4, 20000)]),
                       np.column_stack([rng.uniform(0, 10, 20000), np.zeros(20000), rng.uniform(0, 4, 20000)])])
        t = np.where(rng.random(len(P)) < 0.5, 50.0, 300.0)
        bom = TE.coerencia(P, t, amostras=5000)
        partido = P.copy()
        partido[t > 200] += np.array([0.05, 0.05, 0.04])                 # a 2.ª passagem ao lado: parte-se em duas
        mau = TE.coerencia(partido, t, amostras=5000)
        self.assertLess(bom["mediana"], 0.003, bom)
        self.assertGreater(mau["mediana"], 0.02, mau)
        self.assertGreater(mau["acima_3cm"], 0.3, mau)


def nuvem_copc(nome, com_tempo=True):
    """Grava a nuvem sintética (com os dois cachos do alvo de partida, em t≈5 e t≈395) como COPC nos dados."""
    import json as _json

    import pdal

    import projeto_dados
    xyz, t, obs = sintetico(n=30000)
    ab, l1 = alvo(5.0)
    l2 = local_de(ab, 395.0)[0]
    rng = np.random.default_rng(2)
    extra = np.vstack([c + rng.normal(0, 0.03, (80, 3)) for c in (l1, l2)])
    te = np.concatenate([5.0 + rng.uniform(-1, 1, 80), 395.0 + rng.uniform(-1, 1, 80)])
    xyz, t = np.vstack([xyz, extra]), np.concatenate([t, te])
    campos = [("X", "f8"), ("Y", "f8"), ("Z", "f8"), ("Intensity", "u2")] + ([("GpsTime", "f8")] if com_tempo else [])
    a = np.zeros(len(t), dtype=campos)
    a["X"], a["Y"], a["Z"], a["Intensity"] = xyz[:, 0], xyz[:, 1], xyz[:, 2], 100
    if com_tempo:
        a["GpsTime"] = t
    arq = projeto_dados.resolver_dado(nome)
    arq.parent.mkdir(parents=True, exist_ok=True)
    pdal.Pipeline(_json.dumps([{"type": "writers.copc", "filename": str(arq), "scale_x": 0.001, "scale_y": 0.001,
                                "scale_z": 0.001}]), arrays=[a]).execute()
    obs.append({"nome": "F", "local": l1.tolist(), "absoluto": ab.tolist(), "t": 5.0, "papel": "apoio"})
    return arq, xyz, t, obs, l1


class Servidor(unittest.TestCase):
    """trajetoria.py pelas rotas /api/trajetoria/... (numa cópia de ensaio)."""

    @classmethod
    def setUpClass(cls):
        cls.url = AMB.iniciar_servidor()
        cls.arq, cls.xyz, cls.t, cls.obs, cls.l1 = nuvem_copc("ensaio_traj.copc.laz")
        cls.pid = AMB.projeto("ensaio_traj", epsg=3763, nuvens=["ensaio_traj.copc.laz"])

    url = None

    def pedir(self, rota, corpo=None):
        import json as _json
        import urllib.error
        import urllib.request
        q = urllib.request.Request(self.url + rota, data=None if corpo is None else _json.dumps(corpo).encode("utf-8"),
                                   headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(q, timeout=120) as r:
                return r.status, _json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            return e.code, _json.loads(e.read().decode("utf-8"))

    def esperar(self, tid, tempo=180):
        import time
        fim = time.time() + tempo
        while time.time() < fim:
            _, r = self.pedir(f"/api/trajetoria/tarefa?id={tid}")
            if r.get("estado") in ("feito", "erro"):
                return r
            time.sleep(0.3)
        self.fail("a tarefa não acabou")

    def preparado(self, nuvem="ensaio_traj.copc.laz"):
        c, r = self.pedir("/api/trajetoria/preparar", {"projeto": self.pid, "nuvem": nuvem})
        self.assertEqual(c, 200, r)
        return self.esperar(r["tarefa"])

    def test_preparar(self):
        r = self.preparado()
        self.assertEqual(r["estado"], "feito", r)
        self.assertAlmostEqual(r["resultado"]["duracao"], 400, delta=10)
        self.assertGreater(len(r["resultado"]["caminho"]), 50)

    def test_sem_gpstime(self):
        nuvem_copc("ensaio_sem_tempo.copc.laz", com_tempo=False)
        r = self.preparado("ensaio_sem_tempo.copc.laz")
        self.assertEqual(r["estado"], "erro")
        self.assertIn("GpsTime", r["erro"])

    def test_passagens(self):
        c, r = self.pedir("/api/trajetoria/passagens", {"projeto": self.pid, "nuvem": "ensaio_traj.copc.laz", "ponto": self.l1.tolist()})
        self.assertEqual(c, 200, r)
        self.assertEqual(len(r["passagens"]), 2, r)

    def calcular(self):
        self.preparado()
        c, r = self.pedir("/api/trajetoria/calcular", {"projeto": self.pid, "nuvem": "ensaio_traj.copc.laz",
                                                       "observacoes": self.obs, "modo": "rumo"})
        self.assertEqual(c, 200, r)
        return r["modelo"]

    def test_calcular(self):
        m = self.calcular()
        self.assertLess(m["emq_verificacao"], 0.01, m["residuos"])

    def test_estado(self):
        dados = {"observacoes": self.obs[:2], "modo": "rigido"}
        c, _ = self.pedir("/api/trajetoria/gravar", {"projeto": self.pid, "nuvem": "outra.copc.laz", "dados": dados})
        self.assertEqual(c, 200)
        _, e = self.pedir(f"/api/trajetoria/estado?projeto={self.pid}")
        self.assertEqual(e["leituras"]["outra.copc.laz"]["observacoes"], self.obs[:2])
        self.assertEqual(e["leituras"]["outra.copc.laz"]["modo"], "rigido")
        self.assertFalse((AMB.pasta(self.pid) / "registo.json").exists())

    def test_aplicar(self):
        import hashlib
        import json as _json

        import pdal
        hash_ = lambda p: hashlib.sha256(p.read_bytes()).hexdigest()
        antes = hash_(self.arq)
        self.calcular()
        c, r = self.pedir("/api/trajetoria/aplicar", {"projeto": self.pid, "nuvem": "ensaio_traj.copc.laz", "pdf": False})
        self.assertEqual(c, 200, r)
        fim = self.esperar(r["tarefa"])
        self.assertEqual(fim["estado"], "feito", fim)
        nova = self.arq.parent / fim["resultado"]["nuvem"]
        self.assertEqual(nova.name, "ensaio_traj - corrigida.copc.laz")
        p = pdal.Pipeline(_json.dumps([{"type": "readers.copc", "filename": str(nova)}]))
        p.execute()
        a = p.arrays[0]
        self.assertEqual(len(a), len(self.t))
        por_t = {float(tt): i for i, tt in enumerate(self.t)}
        sel = [k for k in range(len(a)) if 20 <= a["GpsTime"][k] <= 380][:1000]
        idx = [por_t[float(a["GpsTime"][k])] for k in sel]
        certo = verdade(self.xyz[idx], self.t[idx])
        obtido = np.column_stack([a["X"][sel], a["Y"][sel], a["Z"][sel]])
        self.assertLess(np.linalg.norm(obtido - certo, axis=1).max(), 0.01)
        pj = _json.loads((AMB.pasta(self.pid) / "projeto.json").read_text("utf-8"))
        self.assertEqual(pj["nuvens"][:2], ["ensaio_traj.copc.laz", nova.name])
        self.assertEqual(hash_(self.arq), antes)
        h1 = hash_(nova)
        c, r = self.pedir("/api/trajetoria/aplicar", {"projeto": self.pid, "nuvem": "ensaio_traj.copc.laz", "pdf": False})
        fim2 = self.esperar(r["tarefa"])
        self.assertEqual(fim2["resultado"]["nuvem"], "ensaio_traj - corrigida (2).copc.laz")
        self.assertEqual(hash_(nova), h1)
        self.assertEqual(hash_(self.arq), antes)

    def test_relatorio(self):
        self.calcular()
        c, r = self.pedir("/api/trajetoria/aplicar", {"projeto": self.pid, "nuvem": "ensaio_traj.copc.laz", "pdf": False})
        self.assertEqual(c, 200, r)
        fim = self.esperar(r["tarefa"])
        self.assertEqual(fim["estado"], "feito", fim)
        rel = AMB.pasta(self.pid) / "trajetoria" / "ensaio_traj - correção da trajetória.html"
        self.assertEqual(fim["resultado"]["relatorio"], rel.name)
        self.assertTrue(rel.is_file())
        html = rel.read_text("utf-8")
        for t in ("EMQ", "A1", "V2", "<svg", "ensaio_traj - corrigida"):
            self.assertIn(t, html)
        c, r = self.pedir("/api/trajetoria/abrir_relatorio", {"projeto": self.pid, "nuvem": "ensaio_traj.copc.laz", "abrir": False})
        self.assertEqual((c, r.get("ficheiro")), (200, rel.name))

    def test_relatorio_falha_nao_estraga(self):
        """Se o relatório falhar, a nuvem corrigida fica feita e no projeto (o erro vai só como aviso)."""
        import trajetoria_relatorio
        self.calcular()
        original = trajetoria_relatorio.relatorio_trajetoria

        def falha(*a, **k):
            raise OSError("disco cheio")
        trajetoria_relatorio.relatorio_trajetoria = falha
        try:
            c, r = self.pedir("/api/trajetoria/aplicar", {"projeto": self.pid, "nuvem": "ensaio_traj.copc.laz", "pdf": False})
            fim = self.esperar(r["tarefa"])
        finally:
            trajetoria_relatorio.relatorio_trajetoria = original
        self.assertEqual(fim["estado"], "feito", fim)
        self.assertIsNone(fim["resultado"]["relatorio"])
        self.assertIn("disco cheio", fim["resultado"]["aviso"])
        self.assertTrue((self.arq.parent / fim["resultado"]["nuvem"]).is_file())


def gravar_copc(nome, xyz, t):
    import json as _json

    import pdal

    import projeto_dados
    a = np.zeros(len(t), dtype=[("X", "f8"), ("Y", "f8"), ("Z", "f8"), ("Intensity", "u2"), ("GpsTime", "f8")])
    a["X"], a["Y"], a["Z"], a["Intensity"], a["GpsTime"] = xyz[:, 0], xyz[:, 1], xyz[:, 2], 100, t
    arq = projeto_dados.resolver_dado(nome)
    arq.parent.mkdir(parents=True, exist_ok=True)
    pdal.Pipeline(_json.dumps([{"type": "writers.copc", "filename": str(arq), "scale_x": 0.001, "scale_y": 0.001,
                                "scale_z": 0.001, "offset_x": "auto", "offset_y": "auto", "offset_z": "auto"}]), arrays=[a]).execute()
    return arq


class EspacoServidor(unittest.TestCase):
    """Calcular pelo espaço (tarefa, sem preparar), com uma nuvem de referência, e aplicar."""

    @classmethod
    def setUpClass(cls):
        cls.url = AMB.iniciar_servidor()
        P, t = mundo()
        cls.P = P
        gravar_copc("ensaio_esp.copc.laz", para_local(P + deformacao(P)), t)
        gravar_copc("ensaio_esp_ref.copc.laz", P, t)
        cls.pid = AMB.projeto("ensaio_esp", epsg=3763, nuvens=["ensaio_esp.copc.laz", "ensaio_esp_ref.copc.laz"])
        e = Espaco()
        cls.obs = e._obs([(10, 10), (90, 10), (50, 50)]) + e._obs([(85, 85), (15, 80)], "verificacao")

    pedir = Servidor.pedir
    esperar = Servidor.esperar

    def calcular(self, refs):
        c, r = self.pedir("/api/trajetoria/calcular", {"projeto": self.pid, "nuvem": "ensaio_esp.copc.laz", "observacoes": self.obs,
                                                       "modo": "rigido", "opcoes": {"tipo": "espaco", "referencias": refs}})
        self.assertEqual(c, 200, r)
        fim = self.esperar(r["tarefa"])
        self.assertEqual(fim["estado"], "feito", fim)
        return fim["resultado"]["modelo"]

    def test_referencia_e_aplicar(self):
        import json as _json

        import pdal

        import projeto_dados
        so = self.calcular([])
        m = self.calcular(["ensaio_esp_ref.copc.laz"])
        self.assertEqual(m["tipo"], "espaco")
        self.assertGreater(m["ligacoes"]["n"], 500, m["ligacoes"])
        self.assertLess(m["ligacoes"]["depois_p90"], m["ligacoes"]["antes_p90"], m["ligacoes"])
        self.assertLess(m["emq_verificacao"], so["emq_verificacao"])
        self.assertLess(m["emq_verificacao"], 0.02)
        self.assertIn("coerencia", m)
        import trajetoria
        c, r = self.pedir("/api/trajetoria/aplicar", {"projeto": self.pid, "nuvem": "ensaio_esp.copc.laz", "pdf": False})
        self.assertEqual(c, 200, r)
        fim = self.esperar(r["tarefa"], 300)
        self.assertEqual(fim["estado"], "feito", fim)
        alvos = trajetoria._alvos_referencia(self.pid, Path(fim["resultado"]["nuvem"]).name)   # a corrigida conhece os alvos
        self.assertEqual(len(alvos), 3, alvos)
        self.assertIsNone(trajetoria._alvos_referencia(self.pid, "ensaio_esp_ref.copc.laz"))
        p = pdal.Pipeline(_json.dumps([{"type": "readers.copc", "filename": str(projeto_dados.resolver_dado(fim["resultado"]["nuvem"]))}]))
        p.execute()
        a = p.arrays[0]
        Q = np.column_stack([a["X"], a["Y"], a["Z"]])
        from scipy.spatial import cKDTree
        d, _ = cKDTree(self.P).query(Q[::10])
        self.assertLess(np.median(d), 0.6, np.median(d))           # pontos ao acaso: só confere que ficou no sítio
        rel = projeto_dados.pasta(self.pid) / "trajetoria" / "ensaio_esp - correção da trajetória.html"
        self.assertIn("pelo espaço", rel.read_text(encoding="utf-8"))

    def test_referencia_de_si_mesma(self):
        c, r = self.pedir("/api/trajetoria/calcular", {"projeto": self.pid, "nuvem": "ensaio_esp.copc.laz", "observacoes": self.obs,
                                                       "modo": "rigido", "opcoes": {"tipo": "espaco", "referencias": ["ensaio_esp.copc.laz"]}})
        self.assertEqual(c, 400, r)


if __name__ == "__main__":
    unittest.main()
