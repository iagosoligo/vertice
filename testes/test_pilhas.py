"""Volumes de pilhas de madeira por secções (pilhas.py): guardar, contas, Excel, DXF e relatório."""
import json
import re
import unittest
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

import numpy as np

import ambiente

AMB = None


def setUpModule():
    global AMB
    AMB = ambiente.Ambiente()


def tearDownModule():
    AMB.fechar()


COLUNA = 2.5                     # comprimento dos toros
AREA = 54.0                      # trapézio de 20 m de base, 3 m de altura e rampas de 2 m


def nuvem():
    """Duas colunas de toros encostadas (y de 0 a 2,5 e de 2,5 a 5), a segunda 1 m mais baixa, num chão plano a 100 m."""
    from test_planta_nuvem import no_sitio
    rng = np.random.default_rng(5)
    x, y = rng.uniform(-4, 24, 260000), rng.uniform(-4, 9, 260000)
    h = np.clip(np.minimum(x, 20 - x) * 1.5, 0, 3)
    h = np.where((y < 0) | (y > 5), 0, np.where(y > 2.5, h * 2 / 3, h))
    return np.column_stack([no_sitio(np.column_stack([x, y])), 100 + h + rng.normal(0, .01, len(x))])


def eixo(y):
    from test_planta_nuvem import no_sitio
    return no_sitio((-2, y))[0].tolist(), no_sitio((22, y))[0].tolist()


def coluna(i, y, alto, esp=COLUNA):
    a, b = eixo(y)
    return {"id": f"c{i}", "nome": f"Coluna {i}", "esp": esp, "largura": 1.0, "a": a, "meio": [], "b": b,
            "pts": [[2, 100], [4, 100 + alto], [20, 100 + alto], [22, 100]]}


RAIO = 15.0


def no_arco(s, o):
    """(distância ao longo do arco, afastamento para a esquerda) → coordenadas; o arco vira para a esquerda."""
    from test_planta_nuvem import no_sitio
    a, r = np.asarray(s) / RAIO, RAIO - np.asarray(o)
    return no_sitio(np.column_stack([r * np.sin(a), RAIO - r * np.cos(a)]))


def nuvem_curva():
    """A mesma coluna de 54 m², dobrada num arco de 15 m de raio (pelo meio dela), com outra mais baixa encostada por dentro."""
    rng = np.random.default_rng(6)
    s, o = rng.uniform(-4, 24, 260000), rng.uniform(-5, 5, 260000)
    h = np.clip(np.minimum(s, 20 - s) * 1.5, 0, 3)
    h = np.where(np.abs(o) <= 1.25, h, np.where((o > 1.25) & (o <= 3.75), h * 2 / 3, 0))
    return np.column_stack([no_arco(s, o), 100 + h + rng.normal(0, .01, len(s))])


def eixo_curvo():
    return no_arco(np.linspace(-2, 22, 9), np.zeros(9)).tolist()


class Pilhas(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import pilhas
        import projeto_dados
        from test_planta_nuvem import gravar_nuvem
        cls.M, cls.D = pilhas, projeto_dados.dados_multi
        cls.nuvem = gravar_nuvem("ensaio_pilhas.copc.laz", nuvem()).name
        cls.pid = AMB.projeto("ensaio_pilhas", epsg=3763, nuvens=[cls.nuvem])
        cls.pilhas = [{"id": "p1", "nome": "Pilha <A> & B", "coef": 0.6, "colunas": [coluna(1, 1.25, 3), coluna(2, 3.75, 2)]},
                      {"id": "p2", "nome": "Pilha 2", "coef": None, "colunas": [coluna(3, 1.25, 3, None)]}]

    def pedir(self, acao, **k):
        return self.M.tratar(self.D, "/api/pilhas/" + acao, {"projeto": self.pid, **k})

    def test_guardar_e_ler(self):
        self.assertEqual(self.pedir("gravar", pilhas=self.pilhas)[0], 200)
        c, d = self.pedir("ler")
        self.assertEqual((c, d["pilhas"]), (200, self.pilhas))
        mau = [{"colunas": [{"a": [0, 0], "b": [1, 0], "pts": [[0, 0], [1, float("nan")], [2, 0]]}]}]
        self.assertEqual(self.pedir("gravar", pilhas=mau)[0], 400)
        self.assertEqual(self.pedir("ler")[1]["pilhas"], self.pilhas)
        arq = self.M._arq(self.pid)
        arq.write_text("{estragado", "utf-8")
        self.assertEqual(self.pedir("ler")[0], 409)
        self.assertEqual(self.pedir("gravar", projeto="nao_ha", pilhas=[])[0], 400)

    def test_exportar(self):
        import ezdxf
        c, d = self.pedir("exportar", pilhas=self.pilhas, nuvens=[self.nuvem], vista="data:image/jpeg;base64,AAAA")
        self.assertEqual(c, 200, d)
        pasta = Path(d["pasta"])
        self.assertEqual(sorted(f.name for f in pasta.iterdir()), ["pilhas.xlsx", "pilhas_3d.dxf", "pilhas_perfis.dxf", "pilhas_relatorio.html"])
        certo = AREA * COLUNA + AREA * 2 / 3 * COLUNA
        self.assertAlmostEqual(d["volume"], certo, places=6)
        self.assertEqual(d["faltam"], 1)
        # Excel: fórmulas certas (avaliadas aqui) e iguais aos valores guardados
        with zipfile.ZipFile(pasta / "pilhas.xlsx") as z:
            for n in z.namelist():
                ET.fromstring(z.read(n))
            raiz = ET.fromstring(z.read("xl/worksheets/sheet1.xml"))
        ns = {"s": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
        F, V = {}, {}
        for cel in raiz.iterfind(".//s:c", ns):
            f, v = cel.find("s:f", ns), cel.find("s:v", ns)
            if f is not None:
                F[cel.get("r")] = f.text
            if v is not None and v.text:
                V[cel.get("r")] = float(v.text)

        def val(r):
            return conta(F[r]) if r in F else V.get(r, "")

        def conta(f):
            m = re.fullmatch(r"SUM\(([A-Z])(\d+):[A-Z](\d+)\)", f)
            if m:
                return sum(val(f"{m[1]}{i}") or 0 for i in range(int(m[2]), int(m[3]) + 1))
            m = re.fullmatch(r"IF\((.+?),\"\",(.+)\)", f)
            if m:
                cond = re.sub(r"COUNT\((\w+)\)", lambda k: str(int(isinstance(val(k[1]), float))), m[1])
                cond = re.sub(r"(?<!=)=(?!=)", "==", cond)
                return "" if eval(re.sub(r"[A-Z]\d+", lambda k: repr(val(k[0])), cond)) else conta(m[2])     # noqa: S307
            return eval(re.sub(r"[A-Z]\d+", lambda k: repr(val(k[0]) or 0), f))                                  # noqa: S307
        self.assertGreaterEqual(len(F), 10)
        for r in F:
            self.assertAlmostEqual(conta(F[r]) or 0, V.get(r) or 0, places=6, msg=f"{r}: {F[r]}")
        self.assertAlmostEqual(V["G6"], certo, places=6)
        self.assertAlmostEqual(V["I6"], certo * .6, places=6)
        self.assertNotIn("I9", V)                      # falta o coeficiente da outra pilha: sem total sólido
        V["H8"] = 0.5; V["F7"] = 2.0                   # preenchidos no Excel: já há total
        self.assertAlmostEqual(val("I9"), certo * .6 + AREA * 2 * .5, places=6)
        # DXF: os perfis deitados com a área certa; no 3D, no sítio
        perfis = ezdxf.readfile(pasta / "pilhas_perfis.dxf").modelspace().query("LWPOLYLINE")
        self.assertEqual([round(self.M.area([p[:2] for p in l.get_points()]), 6) for l in perfis], [54, 36, 54])
        tres = ezdxf.readfile(pasta / "pilhas_3d.dxf").modelspace().query('POLYLINE[layer=="PILHAS_CONTORNO"]')
        from test_planta_nuvem import no_sitio
        p = next(iter(tres)).vertices[1].dxf.location
        self.assertLess(np.hypot(*(np.array([p.x, p.y]) - no_sitio((2, 1.25))[0])), 1e-6)
        self.assertAlmostEqual(p.z, 103, places=6)
        # relatório: vista, uma planta por pilha e um perfil por coluna, com imagens
        h = (pasta / "pilhas_relatorio.html").read_text("utf-8")
        self.assertEqual(h.count("<svg"), 5); self.assertEqual(h.count("<image "), 5); self.assertEqual(h.count("<img "), 1)
        self.assertIn("Pilha &lt;A&gt; &amp; B", h); self.assertNotIn("<A>", h)
        self.assertIn("225,00", h)

    def test_pilha_curva(self):
        """Eixo em polilinha: a faixa lida, a distância ao longo dele, a conta igual à do arco e os DXF a seguir a curva."""
        import ezdxf
        import eixo_nuvem as E
        import servidor
        from test_planta_nuvem import gravar_nuvem
        nome = gravar_nuvem("ensaio_pilha_curva.copc.laz", nuvem_curva()).name
        P = eixo_curvo()
        self.assertAlmostEqual(E.comprimento(P), 24, delta=.1)
        c, d = servidor.extrair_fatia({"nuvens": [nome], "eixo": P, "largura": 1.0})
        self.assertEqual(c, 200)
        import base64
        xyz = np.frombuffer(base64.b64decode(d["xyz"]), "<f4").reshape(-1, 3) + np.array(d["origem"])
        s, o, dentro = E.projetar(P, xyz[:, 0], xyz[:, 1])
        self.assertTrue(dentro.all()); self.assertLess(np.abs(o).max(), .51)
        self.assertGreater(len(s), 24 * 260000 / 280 * .95)                # a faixa toda, sem buracos nas dobras
        meio = (s > 4.5) & (s < 19.5)
        self.assertLess(np.abs(xyz[meio, 2] - 103).max(), .06)             # nada da coluna do lado, que é 1 m mais baixa
        col = {"id": "x", "nome": "Curva", "esp": COLUNA, "largura": 1.0, "a": P[0], "meio": P[1:-1], "b": P[-1],
               "pts": [[2, 100], [4, 103], [20, 103], [22, 100]]}
        c, d = self.pedir("exportar", pilhas=[{"id": "p", "nome": "P", "coef": None, "colunas": [col]}], nuvens=[nome])
        self.assertEqual(c, 200, d); self.assertAlmostEqual(d["volume"], AREA * COLUNA, places=6)
        msp = ezdxf.readfile(Path(d["pasta"]) / "pilhas_3d.dxf").modelspace()
        V = np.array([v.dxf.location for v in msp.query('POLYLINE[layer=="PILHAS_CONTORNO"]').first.vertices])
        self.assertEqual(len(V), 4 + 2 * 7)                                # os 7 vértices do eixo, em cima e em baixo
        self.assertLess(np.abs(E.projetar(P, V[:, 0], V[:, 1])[1]).max(), 1e-6)
        F = np.array([v.dxf.location for v in msp.query('POLYLINE[layer=="PILHAS_FAIXA"]').first.vertices])[:, :2]
        x, y = (F - F[0]).T
        area = abs((x * np.roll(y, -1) - np.roll(x, -1) * y).sum()) / 2
        self.assertAlmostEqual(area, 20 * COLUNA, delta=.2)                # faixa = comprimento × espessura
        h = (Path(d["pasta"]) / "pilhas_relatorio.html").read_text("utf-8")
        self.assertEqual(h.count("<image "), 2)

    def test_vista_estranha_nao_entra(self):
        c, d = self.pedir("exportar", pilhas=self.pilhas[:1], nuvens=[], vista="data:image/jpeg;base64,x' onerror='1")
        self.assertEqual((c, d["sem_nuvem"]), (200, True))
        self.assertNotIn("onerror", (Path(d["pasta"]) / "pilhas_relatorio.html").read_text("utf-8"))
        self.assertEqual(self.pedir("exportar", pilhas=[])[0], 400)
        self.assertEqual(self.pedir("abrir", nome="../..")[0], 404)


if __name__ == "__main__":
    unittest.main()
