"""
fotogrametria.py — Separador Fotogrametria: das fotos do drone à nuvem, ortofoto e MDS.

O motor é o OpenDroneMap (ODM), instalado à parte (instalador nativo do Windows). Este módulo
não faz fotogrametria: prepara o trabalho, lança o ODM, acompanha-o e traz os resultados para
o projeto. A parte que é nossa é a que o ODM faz mal ou não faz:
  - ler as fotos (posição, altura, câmara, GSD) e mostrá-las no mapa;
  - pontos de apoio e de verificação vindos dos pontos do projeto, marcados nas fotos com a
    posição prevista (o gcp_list.txt sai daqui);
  - passar a nuvem pelo processar.py (solo, COPC) e a ortofoto para a Superfície, no sistema
    de coordenadas do projeto;
  - comparar as cotas dos pontos de apoio e de verificação com o MDS.

Onde ficam as coisas
  <pasta do projeto>\\fotogrametria\\<voo>\\voo.json, apoio.json, qualidade.json   (leves)
  C:\\nuvem\\fotogrametria\\<projeto>\\<voo>\\  pasta de trabalho do ODM (images\\, gcp_list.txt,
      odm_*\\...). É pesada (dezenas de GB) e fica sempre no disco local, nunca na drive.
  <pasta das saídas>\\fotogrametria\\  ortofoto, MDS e MDT já no sistema do projeto.

Pedidos: /api/foto/... (ver tratar_get e tratar_post no fim).
"""

import json
import math
import os
import re
import shutil
import struct
import subprocess
import sys
import threading
import time
from datetime import datetime
from pathlib import Path

import projeto_dados
import idioma

PASTA_APP = Path(__file__).resolve().parent
RAIZ = PASTA_APP.parent
ARQ_CONFIG = PASTA_APP / "config.json"
ID_VOO = re.compile(r"^[a-z0-9_-]{1,60}$")
EXTENSOES = (".jpg", ".jpeg")
DIAGONAL_35MM = 43.2666  # mm, a diagonal do "full frame" que define a focal equivalente

ODM_PROCURAR = [
    os.path.expandvars(r"%LOCALAPPDATA%\Programs\ODM\run.bat"),   # onde o instalador do Consultop o põe
    str(RAIZ / "odm" / "run.bat"),
    r"C:\ODM\run.bat",
    os.path.expandvars(r"%ProgramFiles%\ODM\run.bat"),
    os.path.expandvars(r"%ProgramFiles(x86)%\ODM\run.bat"),
    os.path.expandvars(r"%LOCALAPPDATA%\Programs\ODM\run.bat"),
    os.path.expandvars(r"%USERPROFILE%\ODM\run.bat"),
]

# Metashape Professional (motor alternativo): o metashape.exe corre o motor_metashape.py
MS_PROCURAR = [
    os.path.expandvars(r"%ProgramFiles%\Agisoft\Metashape Pro\metashape.exe"),
    os.path.expandvars(r"%ProgramFiles%\Agisoft\Metashape Professional\metashape.exe"),
    os.path.expandvars(r"%LOCALAPPDATA%\Programs\Agisoft\Metashape Pro\metashape.exe"),
    r"C:\Program Files\Agisoft\Metashape Pro\metashape.exe",
]
MS_OPCOES = [
    {"grupo": "Alinhamento", "nome": "alinhamento", "tipo": "lista", "padrao": "1",
     "valores": [["0", "Máxima (fotos ampliadas 2×)"], ["1", "Alta (fotos inteiras)"], ["2", "Média (1/2)"], ["4", "Baixa (1/4)"]],
     "ajuda": "Precisão da deteção dos pontos homólogos. Alta é o habitual; Máxima só para alvos muito pequenos."},
    {"grupo": "Alinhamento", "nome": "keypoints", "tipo": "numero", "padrao": 40000,
     "ajuda": "Pontos homólogos procurados por foto."},
    {"grupo": "Alinhamento", "nome": "tiepoints", "tipo": "numero", "padrao": 10000,
     "ajuda": "Pontos homólogos usados por foto (0 = sem limite)."},
    {"grupo": "Precisões", "nome": "gcp_xy", "tipo": "numero", "padrao": 0.02,
     "ajuda": "Precisão (m) dos pontos de apoio em planimetria. GNSS RTK: 0,01 a 0,02."},
    {"grupo": "Precisões", "nome": "gcp_z", "tipo": "numero", "padrao": 0.03,
     "ajuda": "Precisão (m) dos pontos de apoio em altimetria."},
    {"grupo": "Precisões", "nome": "marca_px", "tipo": "numero", "padrao": 0.5,
     "ajuda": "Precisão (px) das marcas nas fotos. Com o afinamento no centro do xadrez, 0,3 a 0,5."},
    {"grupo": "Precisões", "nome": "gps_xy", "tipo": "numero", "padrao": 5,
     "ajuda": "Precisão (m) do GPS das fotos sem RTK, em planimetria. As fotos com RTK fixo usam 5 cm."},
    {"grupo": "Precisões", "nome": "gps_z", "tipo": "numero", "padrao": 10,
     "ajuda": "Precisão (m) do GPS das fotos sem RTK, em altimetria (a altitude da DJI é pouco fiável)."},
    {"grupo": "Calibração da câmara", "nome": "fit_b", "tipo": "sim", "padrao": False,
     "ajuda": "Ajustar também b1 e b2 (afinidade e não-ortogonalidade). Normalmente desligado nos drones."},
    {"grupo": "Calibração da câmara", "nome": "fit_k4", "tipo": "sim", "padrao": False,
     "ajuda": "Ajustar também k4 (distorção radial de ordem alta). Só com lentes muito distorcidas."},
    {"grupo": "Calibração da câmara", "nome": "adaptativo", "tipo": "sim", "padrao": False,
     "ajuda": "O Metashape escolhe que parâmetros ajustar (adaptive fitting)."},
    {"grupo": "Calibração da câmara", "nome": "limpar", "tipo": "sim", "padrao": False,
     "ajuda": "Antes de otimizar, tirar os pontos homólogos com erro de reprojeção acima do limite (gradual selection)."},
    {"grupo": "Calibração da câmara", "nome": "limpar_px", "tipo": "numero", "padrao": 0.5,
     "ajuda": "Limite (px) da limpeza dos pontos homólogos."},
    {"grupo": "Nuvem densa", "nome": "profundidade", "tipo": "lista", "padrao": "2",
     "valores": [["1", "Ultra (fotos inteiras)"], ["2", "Alta (1/2)"], ["4", "Média (1/4)"], ["8", "Baixa (1/8)"]],
     "ajuda": "Resolução dos mapas de profundidade. Alta é o habitual em topografia; Ultra demora cerca de 4×."},
    {"grupo": "Nuvem densa", "nome": "filtro", "tipo": "lista", "padrao": "suave",
     "valores": [["suave", "Suave (mantém detalhe)"], ["moderado", "Moderado"], ["agressivo", "Agressivo (tira mais ruído)"], ["nenhum", "Nenhum"]],
     "ajuda": "Filtro dos mapas de profundidade. Suave para terrenos com pormenor (muros, lancis)."},
    {"grupo": "Execução", "nome": "so_ajuste", "tipo": "sim", "padrao": False,
     "ajuda": "Parar depois do ajuste: só o erro dos marcadores (rápido, para afinar marcas e precisões)."},
]

# Etapas do ODM pela ordem em que correm, com o peso aproximado no tempo total (para a barra)
ETAPAS = [
    ("dataset", "A ler as fotos", 2),
    ("split", "A dividir em sub-modelos", 1),
    ("merge", "A juntar sub-modelos", 1),
    ("opensfm", "Alinhamento das fotos (pontos homólogos)", 30),
    ("openmvs", "Nuvem densa", 35),
    ("odm_filterpoints", "Filtrar a nuvem", 3),
    ("odm_meshing", "Malha", 6),
    ("mvs_texturing", "Textura", 6),
    ("odm_georeferencing", "Georreferenciação", 4),
    ("odm_dem", "MDS e MDT", 5),
    ("odm_orthophoto", "Ortofoto", 6),
    ("odm_report", "Relatório", 1),
    ("odm_postprocess", "A terminar", 1),
]

QUALIDADES = {
    # feature-quality: deteção dos pontos homólogos; pc-quality: densidade da nuvem densa;
    # extra: outras opções do perfil (as escolhidas à mão em "Todas as opções" ganham sempre)
    "rapida": {"rotulo": "Rápida (verificar o voo)", "feature": "medium", "pc": "low", "extra": {}},
    "normal": {"rotulo": "Normal", "feature": "high", "pc": "medium", "extra": {}},
    "alta": {"rotulo": "Alta (entrega)", "feature": "high", "pc": "high", "extra": {}},
    "topografia": {"rotulo": "Topografia (precisão)", "feature": "high", "pc": "high",
                   "extra": {"min-num-features": 20000, "camera-lens": "brown"}},
}

# Opções do ODM mostradas em "Todas as opções" (nome = a opção do ODM, sem os --).
# padrao = o valor do ODM quando não se diz nada (vazio na interface = não se passa).
ODM_OPCOES = [
    {"grupo": "Alinhamento das fotos", "nome": "feature-quality", "tipo": "lista", "padrao": "high",
     "valores": ["ultra", "high", "medium", "low", "lowest"],
     "ajuda": "Qualidade da deteção dos pontos homólogos. ultra demora muito com fotos de 48 MP."},
    {"grupo": "Alinhamento das fotos", "nome": "min-num-features", "tipo": "numero", "padrao": 10000,
     "ajuda": "Pontos homólogos por foto. Mais (20 000 a 40 000) ajuda em zonas uniformes (betão, asfalto, relva)."},
    {"grupo": "Alinhamento das fotos", "nome": "matcher-neighbors", "tipo": "numero", "padrao": 0,
     "ajuda": "Comparar cada foto só com as N mais próximas pelo GPS (0 = automático, por triangulação)."},
    {"grupo": "Alinhamento das fotos", "nome": "sfm-algorithm", "tipo": "lista", "padrao": "incremental",
     "valores": ["incremental", "triangulation", "planar"],
     "ajuda": "incremental é o mais robusto. planar só para terreno plano, voo a altura fixa e só fotos verticais."},
    {"grupo": "Câmara", "nome": "camera-lens", "tipo": "lista", "padrao": "auto",
     "valores": ["auto", "perspective", "brown", "fisheye"],
     "ajuda": "Modelo da lente. brown modela melhor a distorção das câmaras de drone e costuma reduzir a 'bacia'."},
    {"grupo": "Câmara", "nome": "rolling-shutter-readout", "tipo": "numero", "padrao": 0,
     "ajuda": "Tempo de leitura do sensor em ms (0 = base de dados do ODM). Só conta com o obturador eletrónico ligado."},
    {"grupo": "Câmara", "nome": "use-fixed-camera-params", "tipo": "sim", "padrao": False,
     "ajuda": "Não reajustar a calibração da câmara. Às vezes corrige a 'bacia', sobretudo com obturador eletrónico; noutras piora."},
    {"grupo": "Câmara", "nome": "cameras", "tipo": "voo", "padrao": "",
     "ajuda": "Usar a calibração da câmara calculada noutro voo (de preferência um voo com fotos oblíquas e bom resultado)."},
    {"grupo": "Georreferência", "nome": "force-gps", "tipo": "sim", "padrao": False,
     "ajuda": "Usar também o GPS das fotos com os pontos de apoio. Só com RTK/PPK; sem RTK estraga a precisão."},
    {"grupo": "Georreferência", "nome": "gps-accuracy", "tipo": "numero", "padrao": 3,
     "ajuda": "Precisão do GPS das fotos (m). Sem pontos de apoio, baixar ajuda a controlar a 'bacia' em áreas grandes."},
    {"grupo": "Nuvem densa", "nome": "pc-quality", "tipo": "lista", "padrao": "medium",
     "valores": ["ultra", "high", "medium", "low", "lowest"],
     "ajuda": "Densidade da nuvem. Cada nível acima demora cerca de 4 vezes mais. high para topografia."},
    {"grupo": "Nuvem densa", "nome": "pc-filter", "tipo": "numero", "padrao": 5,
     "ajuda": "Tira pontos a mais de N desvios-padrão dos vizinhos (0 = não filtra)."},
    {"grupo": "Nuvem densa", "nome": "pc-skip-geometric", "tipo": "sim", "padrao": False,
     "ajuda": "Saltar a verificação geométrica dos mapas de profundidade (mais rápido, nuvem pior)."},
    {"grupo": "MDS e ortomosaico", "nome": "dem-gapfill-steps", "tipo": "numero", "padrao": 3,
     "ajuda": "Passos para tapar buracos no MDS por interpolação (0 = deixa os buracos)."},
    {"grupo": "MDS e ortomosaico", "nome": "use-3dmesh", "tipo": "sim", "padrao": False,
     "ajuda": "Ortomosaico a partir da malha 3D completa (melhor em fachadas e taludes muito inclinados)."},
    {"grupo": "MDS e ortomosaico", "nome": "orthophoto-cutline", "tipo": "sim", "padrao": False,
     "ajuda": "Gera o polígono do limite útil do ortomosaico (para juntar vários voos)."},
    {"grupo": "MDS e ortomosaico", "nome": "crop", "tipo": "numero", "padrao": 3,
     "ajuda": "Cortar N metros na borda dos resultados (0 = não corta)."},
    {"grupo": "MDS e ortomosaico", "nome": "auto-boundary", "tipo": "sim", "padrao": False,
     "ajuda": "Limitar a reconstrução à zona das fotos (tira fundo distante)."},
]


# ---------------------------------------------------------------- utilitários
def agora():
    return datetime.now().isoformat(timespec="minutes")


def ler_json(arq, padrao):
    try:
        return json.loads(Path(arq).read_text("utf-8"))
    except (OSError, ValueError):
        return padrao


def gravar_json(arq, dados):
    arq = Path(arq)
    arq.parent.mkdir(parents=True, exist_ok=True)
    tmp = arq.with_name(arq.name + ".tmp")
    tmp.write_text(json.dumps(dados, ensure_ascii=False, indent=1), "utf-8")
    os.replace(tmp, arq)


def slug(texto):
    import unicodedata

    t = unicodedata.normalize("NFKD", str(texto)).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9_-]+", "_", t).strip("_")[:60] or "voo"


def python_consola():
    exe = Path(sys.executable)
    if exe.name.lower() == "pythonw.exe" and exe.with_name("python.exe").exists():
        return str(exe.with_name("python.exe"))
    return sys.executable


def sem_janela():
    return {"creationflags": subprocess.CREATE_NO_WINDOW} if os.name == "nt" else {}


# ---------------------------------------------------------------- EXIF e XMP (só o cabeçalho, sem abrir a imagem)
def _ifd(tiff, inicio, fmt):
    """Lê uma IFD do TIFF interno do EXIF: {tag: valor}."""
    out = {}
    try:
        n = struct.unpack(fmt + "H", tiff[inicio:inicio + 2])[0]
    except struct.error:
        return out
    tamanhos = {1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8, 11: 4, 12: 8}
    for i in range(n):
        p = inicio + 2 + i * 12
        if p + 12 > len(tiff):
            break
        tag, tipo, conta = struct.unpack(fmt + "HHI", tiff[p:p + 8])
        tam = tamanhos.get(tipo, 1) * conta
        if tam <= 4:
            bruto = tiff[p + 8:p + 8 + tam]
        else:
            off = struct.unpack(fmt + "I", tiff[p + 8:p + 12])[0]
            bruto = tiff[off:off + tam]
        try:
            if tipo == 2:
                v = bruto.split(b"\0", 1)[0].decode("latin-1").strip()
            elif tipo == 3:
                v = struct.unpack(fmt + "H" * conta, bruto)
            elif tipo == 4:
                v = struct.unpack(fmt + "I" * conta, bruto)
            elif tipo == 9:
                v = struct.unpack(fmt + "i" * conta, bruto)
            elif tipo in (5, 10):
                c = "I" if tipo == 5 else "i"
                pares = struct.unpack(fmt + c * (2 * conta), bruto)
                v = tuple(pares[k] / pares[k + 1] if pares[k + 1] else 0.0 for k in range(0, len(pares), 2))
            elif tipo == 11:
                v = struct.unpack(fmt + "f" * conta, bruto)
            elif tipo == 12:
                v = struct.unpack(fmt + "d" * conta, bruto)
            elif tipo == 1:
                v = tuple(bruto)
            else:
                v = bruto
        except struct.error:
            continue
        if isinstance(v, tuple) and len(v) == 1:
            v = v[0]
        out[tag] = v
    return out


def _graus(v, ref):
    if not isinstance(v, tuple) or len(v) < 3:
        return None
    g = v[0] + v[1] / 60 + v[2] / 3600
    return -g if str(ref).upper() in ("S", "W") else g


def _xmp(texto, nome):
    """drone-dji:Nome="valor" ou <drone-dji:Nome>valor</...> (as duas formas aparecem)."""
    m = re.search(r'[:]' + nome + r'\s*=\s*"([^"]*)"', texto) or \
        re.search(r'[:]' + nome + r'>([^<]*)<', texto)
    if not m:
        return None
    try:
        return float(m.group(1).replace("+", ""))
    except ValueError:
        return m.group(1)


def ler_metadados(caminho):
    """Posição, câmara e orientação de uma foto JPEG. Lê só os segmentos do cabeçalho."""
    exif = xmp = None
    largura = altura = None
    try:
        with open(caminho, "rb") as f:
            if f.read(2) != b"\xff\xd8":
                return None
            while True:
                m = f.read(2)
                if len(m) < 2 or m[0] != 0xFF:
                    break
                marca = m[1]
                if marca == 0xFF:          # enchimento
                    f.seek(-1, 1)
                    continue
                if marca in (0xD9, 0xDA):  # fim ou início dos dados da imagem
                    break
                if marca == 0x01 or 0xD0 <= marca <= 0xD7:
                    continue
                n = struct.unpack(">H", f.read(2))[0]
                if marca == 0xE1:
                    dados = f.read(n - 2)
                    if dados.startswith(b"Exif\0\0") and exif is None:
                        exif = dados[6:]
                    elif dados.startswith(b"http://ns.adobe.com/xap/1.0/\0") and xmp is None:
                        xmp = dados[29:].decode("utf-8", "replace")
                elif marca in (0xC0, 0xC1, 0xC2):
                    dados = f.read(n - 2)
                    altura, largura = struct.unpack(">HH", dados[1:5])
                else:
                    f.seek(n - 2, 1)
    except OSError:
        return None

    r = {"w": largura, "h": altura}
    if exif and exif[:2] in (b"II", b"MM"):
        fmt = "<" if exif[:2] == b"II" else ">"
        ifd0 = _ifd(exif, struct.unpack(fmt + "I", exif[4:8])[0], fmt)
        r["fabricante"] = ifd0.get(0x010F) or ""
        r["modelo"] = ifd0.get(0x0110) or ""
        sub = _ifd(exif, ifd0[0x8769], fmt) if 0x8769 in ifd0 else {}
        gps = _ifd(exif, ifd0[0x8825], fmt) if 0x8825 in ifd0 else {}
        r["data"] = sub.get(0x9003) or ifd0.get(0x0132) or ""
        r["focal"] = sub.get(0x920A)
        r["focal35"] = sub.get(0xA405)
        if not r["w"]:
            r["w"], r["h"] = sub.get(0xA002), sub.get(0xA003)
        lat, lon = _graus(gps.get(2), gps.get(1)), _graus(gps.get(4), gps.get(3))
        if lat is not None and lon is not None and not (lat == 0 and lon == 0):
            r["lat"], r["lon"] = lat, lon
            alt = gps.get(6)
            if isinstance(alt, (int, float)):
                ref = gps.get(5)
                r["alt"] = -alt if ref in (1, b"\x01") else alt
    if xmp:
        for chave, nome in (("alt_rel", "RelativeAltitude"), ("alt_abs", "AbsoluteAltitude"),
                            ("guinada", "GimbalYawDegree"), ("inclinacao", "GimbalPitchDegree"),
                            ("guinada_voo", "FlightYawDegree"), ("rtk", "RtkFlag")):
            v = _xmp(xmp, nome)
            if isinstance(v, float):
                r[chave] = v
    # só números e texto (vai para o voo.json)
    return {k: v for k, v in r.items() if isinstance(v, (int, float, str)) and not isinstance(v, bool)}


def gsd_m(meta, altura_m):
    """Tamanho do pixel no chão (m) a uma dada distância, pela focal equivalente em 35 mm."""
    w, h, f35 = meta.get("w"), meta.get("h"), meta.get("focal35")
    if not (w and h and f35 and altura_m and altura_m > 0):
        return None
    return altura_m * DIAGONAL_35MM / (f35 * math.hypot(w, h))


# ---------------------------------------------------------------- coordenadas
def transformador(epsg_destino):
    """WGS84 (lat, lon) → sistema do projeto (E, N)."""
    from osgeo import osr

    a, b = osr.SpatialReference(), osr.SpatialReference()
    a.ImportFromEPSG(4326)
    if b.ImportFromEPSG(int(epsg_destino)) != 0:
        raise ValueError(idioma.t("O EPSG {epsg_destino} não é conhecido.", epsg_destino=epsg_destino))
    for s in (a, b):
        s.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    ct = osr.CoordinateTransformation(a, b)

    def f(lat, lon):
        x, y, *_ = ct.TransformPoint(lon, lat)
        return x, y
    return f


def epsg_projeto(pid):
    p = ler_json(projeto_dados.arq(pid, "projeto"), {})
    try:
        return int(p.get("epsg") or 3763)
    except (TypeError, ValueError):
        return 3763


def mesmo_sistema(wkt, epsg):
    """O sistema de um ficheiro (WKT) é o EPSG pedido? Na dúvida, diz que não (e reprojeta-se)."""
    if not wkt:
        return False
    from osgeo import osr

    a, b = osr.SpatialReference(), osr.SpatialReference()
    try:
        if a.SetFromUserInput(wkt) != 0 or b.ImportFromEPSG(int(epsg)) != 0:
            return False
    except RuntimeError:
        return False
    return bool(a.IsSameHoriz(b)) if hasattr(a, "IsSameHoriz") else bool(a.IsSame(b))


# ---------------------------------------------------------------- caminhos de um voo
def _valido(pid, voo=None):
    if not projeto_dados.existe(pid):
        return False
    return voo is None or bool(ID_VOO.match(str(voo)))


def pasta_voo(pid, voo):
    return projeto_dados.pasta(pid) / "fotogrametria" / voo


def pasta_trabalho(pid, voo):
    """Pasta de trabalho do ODM/Metashape: dentro do voo, na pasta do projeto
    (<projeto>\\fotogrametria\\<voo>\\trabalho). "trabalho_foto" no config.json manda-a para outro disco.
    Trabalhos antigos, de antes desta arrumação, continuam a ser encontrados onde estão até se usar
    "Juntar tudo na pasta do projeto" (página Projeto)."""
    c = ler_json(ARQ_CONFIG, {}).get("trabalho_foto")
    if c:
        return Path(c) / pid / voo
    novo = pasta_voo(pid, voo) / "trabalho"
    if novo.is_dir():
        return novo
    import arrumar

    for velha in arrumar.pastas_trabalho_antigas(pid, voo):
        if velha.is_dir():
            return velha
    return novo


def sem_espacos(pasta, pid, voo):
    """Os .bat do ODM dão-se mal com espaços no caminho. Se a pasta os tiver, o ODM recebe uma
    'junction' do Windows sem espaços que aponta para ela (os ficheiros ficam no projeto)."""
    if " " not in str(pasta) or os.name != "nt":
        return pasta
    base = Path(os.environ.get("LOCALAPPDATA") or Path.home()) / "ConsultopFotogrametria" / "_ligacoes"
    if " " in str(base):
        return pasta
    base.mkdir(parents=True, exist_ok=True)
    lig = base / f"{pid}__{voo}"
    if os.path.lexists(lig):
        try:
            os.rmdir(lig)               # numa junction tira só a ligação, não o conteúdo
        except OSError:
            return pasta
    r = subprocess.run(["cmd", "/c", "mklink", "/J", str(lig), str(pasta)], capture_output=True, **sem_janela())
    return lig if r.returncode == 0 and lig.is_dir() else pasta


def pasta_saidas_foto(pid):
    s = projeto_dados.pasta_saidas(pid)
    return (s / "fotogrametria") if s else None


def ler_voo(pid, voo):
    return ler_json(pasta_voo(pid, voo) / "voo.json", None)


def ler_apoio(pid, voo):
    d = ler_json(pasta_voo(pid, voo) / "apoio.json", {})
    d.setdefault("pontos", [])
    d.setdefault("marcas", {})
    return d


def listar_voos(pid):
    base = projeto_dados.pasta(pid) / "fotogrametria"
    out = []
    if base.is_dir():
        for d in sorted(base.iterdir()):
            v = ler_json(d / "voo.json", None)
            if isinstance(v, dict):
                out.append(resumo_voo(pid, d.name, v))
    return sorted(out, key=lambda v: v.get("criado_em") or "", reverse=True)


def resumo_voo(pid, voo, v):
    fotos = v.get("fotos", [])
    ap = ler_apoio(pid, voo)
    return {"id": voo, "nome": v.get("nome", voo), "pasta_fotos": v.get("pasta_fotos"),
            "fotos": len(fotos), "excluidas": sum(1 for f in fotos if f.get("excluida")),
            "pasta_existe": Path(v.get("pasta_fotos") or "").is_dir(),
            "apoio": sum(1 for p in ap["pontos"] if p.get("papel") == "apoio"),
            "verificacao": sum(1 for p in ap["pontos"] if p.get("papel") == "verificacao"),
            "criado_em": v.get("criado_em"), "resultados": resultados(pid, voo),
            "tem_cameras": (pasta_trabalho(pid, voo) / "cameras.json").is_file()}


# ---------------------------------------------------------------- criar um voo a partir de uma pasta de fotos
TRAVA_DIALOGO = threading.Lock()


def escolher_pasta(titulo, inicial=None):
    if not TRAVA_DIALOGO.acquire(blocking=False):
        return None, "A janela de escolha já está aberta (veja a barra de tarefas)."
    try:
        import tkinter as tk
        from tkinter import filedialog

        raiz = tk.Tk()
        raiz.withdraw()
        raiz.attributes("-topmost", True)
        c = filedialog.askdirectory(parent=raiz, title=titulo, initialdir=inicial or str(Path.home()))
        raiz.destroy()
    finally:
        TRAVA_DIALOGO.release()
    return (c or None), None


def ler_fotos(pasta, epsg):
    fotos, sem_gps = [], 0
    ct = transformador(epsg)
    for f in sorted(Path(pasta).iterdir(), key=lambda p: p.name.lower()):
        if not f.is_file() or f.suffix.lower() not in EXTENSOES:
            continue
        m = ler_metadados(f) or {}
        item = {"nome": f.name, **{k: m.get(k) for k in ("w", "h", "data", "focal", "focal35", "alt", "alt_rel",
                                                           "alt_abs", "guinada", "inclinacao", "guinada_voo", "rtk")}}
        item["camara"] = " ".join(x for x in (m.get("fabricante"), m.get("modelo")) if x).strip()
        if "lat" in m:
            item["lat"], item["lon"] = round(m["lat"], 8), round(m["lon"], 8)
            item["e"], item["n"] = (round(c, 3) for c in ct(m["lat"], m["lon"]))
        else:
            sem_gps += 1
        fotos.append({k: v for k, v in item.items() if v not in (None, "")})
    return fotos, sem_gps


def resumo_camara(fotos):
    """A câmara mais frequente, altura de voo típica e GSD (para as predefinições do ODM)."""
    if not fotos:
        return {}
    camaras = {}
    for f in fotos:
        camaras[f.get("camara", "?")] = camaras.get(f.get("camara", "?"), 0) + 1
    principal = max(camaras, key=camaras.get)
    alturas = sorted(f["alt_rel"] for f in fotos if isinstance(f.get("alt_rel"), (int, float)) and f["alt_rel"] > 1)
    h = alturas[len(alturas) // 2] if alturas else None
    exemplo = next((f for f in fotos if f.get("camara") == principal), fotos[0])
    g = gsd_m(exemplo, h) if h else None
    datas = sorted(f["data"] for f in fotos if f.get("data"))
    nadir = [f for f in fotos if isinstance(f.get("inclinacao"), (int, float))]
    return {"camara": principal, "camaras": camaras, "altura_tipica": h, "gsd_cm": round(g * 100, 2) if g else None,
            "w": exemplo.get("w"), "h": exemplo.get("h"), "focal35": exemplo.get("focal35"),
            "data_inicio": datas[0] if datas else None, "data_fim": datas[-1] if datas else None,
            "obliquas": sum(1 for f in nadir if f["inclinacao"] > -75),
            "rtk": sum(1 for f in fotos if f.get("rtk") == 50),
            "obturador_rolante": obturador_rolante(principal)}


# Câmaras com obturador eletrónico (rolling shutter): a foto "escorrega" com o drone em movimento e o ODM
# corrige se lhe dissermos. DJI Mini 4 Pro = FC8482. Na dúvida fica desligado e escolhe-se à mão.
ROLLING_SHUTTER = ("FC8482", "FC3582", "FC3682", "FC7303", "FC7203", "FC3170", "FC3411", "FC220", "FC330")


def obturador_rolante(camara):
    c = str(camara).upper()
    return "MINI" in c or any(m in c for m in ROLLING_SHUTTER)


def novo_voo(pedido):
    pid = str(pedido.get("projeto") or "")
    if not _valido(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    nome = str(pedido.get("nome") or "").strip()
    pasta = pedido.get("pasta")
    if not pasta:
        pasta, erro = escolher_pasta("Pasta com as fotos do voo")
        if erro:
            return 409, {"erro": erro}
        if not pasta:
            return 200, {"cancelado": True}
    pasta = Path(str(pasta))
    if not pasta.is_dir():
        return 400, {"erro": idioma.t("A pasta das fotos não existe.")}
    epsg = epsg_projeto(pid)
    try:
        fotos, sem_gps = ler_fotos(pasta, epsg)
    except ImportError:
        return 500, {"erro": idioma.t("Falta o GDAL no ambiente Python (é o mesmo do KML).")}
    except ValueError as e:
        return 400, {"erro": str(e)}
    if not fotos:
        return 400, {"erro": idioma.t("Não encontrei fotos JPG nessa pasta.")}
    if sem_gps == len(fotos):
        return 400, {"erro": idioma.t("Nenhuma foto tem posição GPS. O ODM precisa dela (ou de um geo.txt).")}
    nome = nome or pasta.name
    base = slug(nome)
    voo, k = base, 2
    # uma pasta de trabalho que ficou de um voo apagado com o mesmo nome não se mistura com a do voo novo
    while (pasta_voo(pid, voo) / "voo.json").exists() or (pasta_voo(pid, voo) / "trabalho").is_dir():
        voo, k = f"{base}_{k}", k + 1
    v = {"nome": nome, "pasta_fotos": str(pasta.resolve()), "epsg": epsg, "criado_em": agora(),
         "fotos": fotos, "camara": resumo_camara(fotos), "sem_gps": sem_gps, "opcoes": {}}
    gravar_json(pasta_voo(pid, voo) / "voo.json", v)
    return 200, {"ok": True, "voo": voo, "fotos": len(fotos), "sem_gps": sem_gps}


def dados_voo(pid, voo):
    if not _valido(pid, voo):
        return 404, {"erro": idioma.t("Voo não encontrado.")}
    v = ler_voo(pid, voo)
    if not v:
        return 404, {"erro": idioma.t("Voo não encontrado.")}
    ap = ler_apoio(pid, voo)
    pontos = {str(p["num"]): p for p in projeto_dados.ler_pontos(pid)["pontos"]}
    for a in ap["pontos"]:
        q = pontos.get(str(a["num"]))
        a["existe"] = bool(q)
        if q:
            a.update({"x": q["x"], "y": q["y"], "z": q["z"], "desc": q.get("desc", "")})
        a["marcas"] = len(ap["marcas"].get(str(a["num"]), []))
    return 200, {"id": voo, **v, "apoio": ap, "pasta_existe": Path(v.get("pasta_fotos") or "").is_dir(),
                 "resultados": resultados(pid, voo), "qualidade": ler_json(pasta_voo(pid, voo) / "qualidade.json", None),
                 "estatisticas": estatisticas_odm(pid, voo), "ortomosaico": ler_json(pasta_voo(pid, voo) / "ortomosaico.json", None),
                 "trabalho_pasta": str(pasta_trabalho(pid, voo)), "saidas_pasta": str(pasta_saidas_foto(pid) or "")}


def gravar_opcoes(pedido):
    pid, voo = str(pedido.get("projeto") or ""), str(pedido.get("voo") or "")
    v = ler_voo(pid, voo) if _valido(pid, voo) else None
    if not v:
        return 404, {"erro": idioma.t("Voo não encontrado.")}
    if isinstance(pedido.get("opcoes"), dict):
        v["opcoes"] = pedido["opcoes"]
    if isinstance(pedido.get("excluidas"), list):
        fora = {str(n) for n in pedido["excluidas"]}
        for f in v["fotos"]:
            if f["nome"] in fora:
                f["excluida"] = True
            else:
                f.pop("excluida", None)
    if "nome" in pedido and str(pedido["nome"]).strip():
        v["nome"] = str(pedido["nome"]).strip()
    gravar_json(pasta_voo(pid, voo) / "voo.json", v)
    return 200, {"ok": True}


def apagar_voo(pedido):
    pid, voo = str(pedido.get("projeto") or ""), str(pedido.get("voo") or "")
    if not _valido(pid, voo) or not pasta_voo(pid, voo).is_dir():
        return 404, {"erro": idioma.t("Voo não encontrado.")}
    if TRABALHO.get("estado") == "a_processar" and TRABALHO.get("voo") == voo and TRABALHO.get("projeto") == pid:
        return 409, {"erro": idioma.t("Este voo está a ser processado. Cancele primeiro.")}
    trabalho = pasta_trabalho(pid, voo)
    if pedido.get("trabalho"):   # a pasta pesada do ODM (as fotos originais nunca são tocadas)
        shutil.rmtree(trabalho, ignore_errors=True)
        shutil.rmtree(pasta_voo(pid, voo), ignore_errors=True)
    elif trabalho.is_dir() and trabalho.parent == pasta_voo(pid, voo):   # está dentro do voo: sai tudo menos ela
        for f in pasta_voo(pid, voo).iterdir():
            if f == trabalho:
                continue
            if f.is_dir():
                shutil.rmtree(f, ignore_errors=True)
            else:
                f.unlink(missing_ok=True)
    else:
        shutil.rmtree(pasta_voo(pid, voo), ignore_errors=True)
    return 200, {"ok": True}


# ---------------------------------------------------------------- pontos de apoio
def gravar_apoio(pedido):
    pid, voo = str(pedido.get("projeto") or ""), str(pedido.get("voo") or "")
    if not _valido(pid, voo) or not ler_voo(pid, voo):
        return 404, {"erro": idioma.t("Voo não encontrado.")}
    lista = pedido.get("pontos")
    if not isinstance(lista, list):
        return 400, {"erro": idioma.t("Lista de pontos inválida.")}
    ap = ler_apoio(pid, voo)
    limpos, vistos = [], set()
    for p in lista:
        num = str((p or {}).get("num", "")).strip()
        if not num or num in vistos:
            continue
        vistos.add(num)
        limpos.append({"num": num, "papel": "verificacao" if p.get("papel") == "verificacao" else "apoio"})
    ap["pontos"] = limpos
    gravar_json(pasta_voo(pid, voo) / "apoio.json", {"pontos": limpos, "marcas": ap["marcas"]})
    return 200, {"ok": True, "total": len(limpos)}


def gravar_marca(pedido):
    pid, voo = str(pedido.get("projeto") or ""), str(pedido.get("voo") or "")
    v = ler_voo(pid, voo) if _valido(pid, voo) else None
    if not v:
        return 404, {"erro": idioma.t("Voo não encontrado.")}
    num, foto = str(pedido.get("num") or ""), str(pedido.get("foto") or "")
    if not num or not any(f["nome"] == foto for f in v["fotos"]):
        return 400, {"erro": idioma.t("Ponto ou foto inválidos.")}
    ap = ler_apoio(pid, voo)
    marcas = [m for m in ap["marcas"].get(num, []) if m["foto"] != foto]
    if not pedido.get("apagar"):
        try:
            u, w = float(pedido["u"]), float(pedido["v"])
        except (KeyError, TypeError, ValueError):
            return 400, {"erro": idioma.t("Posição inválida.")}
        m = {"foto": foto, "u": round(u, 2), "v": round(w, 2)}
        c = pedido.get("clique")            # onde o utilizador clicou, se a marca foi afinada (para poder repor)
        if isinstance(c, list) and len(c) == 2:
            try:
                m["clique"] = [round(float(c[0]), 2), round(float(c[1]), 2)]
            except (TypeError, ValueError):
                pass
        marcas.append(m)
    ap["marcas"][num] = marcas
    if not marcas:
        ap["marcas"].pop(num, None)
    gravar_json(pasta_voo(pid, voo) / "apoio.json", ap)
    return 200, {"ok": True, "marcas": marcas}


def afinar_marca(pedido):
    """Centro do alvo de xadrez perto de (u, v), em píxeis da foto inteira (canto superior esquerdo = 0)."""
    pid, voo = str(pedido.get("projeto") or ""), str(pedido.get("voo") or "")
    c = _foto(pid, voo, Path(str(pedido.get("foto") or "")).name)
    if not c:
        return 404, {"erro": idioma.t("Foto não encontrada.")}
    try:
        u, v = float(pedido["u"]), float(pedido["v"])
    except (KeyError, TypeError, ValueError):
        return 400, {"erro": idioma.t("Posição inválida.")}
    import numpy as np
    from osgeo import gdal

    import alvo_centro

    ds = gdal.Open(str(c))
    W, H = ds.RasterXSize, ds.RasterYSize
    M = 24                                   # alcance (3) + janela (8) + o ruído do chão à volta (15)
    x0, y0 = max(0, int(u) - M), max(0, int(v) - M)
    x1, y1 = min(W, int(u) + M + 1), min(H, int(v) + M + 1)
    if x1 - x0 < 20 or y1 - y0 < 20:
        return 200, {"ok": False, "motivo": idioma.t("Muito perto da borda da foto.")}
    bandas = [ds.GetRasterBand(i + 1).ReadAsArray(x0, y0, x1 - x0, y1 - y0).astype(float)
              for i in range(min(3, ds.RasterCount))]
    cinza = (0.299 * bandas[0] + 0.587 * bandas[1] + 0.114 * bandas[2]) if len(bandas) == 3 else bandas[0]
    # u, v contínuos (o píxel i vai de i a i+1); no recorte, o centro do píxel i é o índice i
    r = alvo_centro.centro_alvo(cinza, u - x0 - 0.5, v - y0 - 0.5)
    out = {"ok": bool(r.get("ok")), "motivo": r.get("motivo")}
    if "x" in r:
        ua, va = r["x"] + x0 + 0.5, r["y"] + y0 + 0.5
        out.update(u=round(ua, 2), v=round(va, 2), desvio=round(math.hypot(ua - u, va - v), 2),
                   qualidade=round(r["qualidade"], 2), contraste=r.get("amplitude"), ruido=r.get("ruido"))
    return 200, out


def _modelo(foto, escala=1.0):
    """Parâmetros do modelo vertical simples de uma foto: (g, psi) ou None se não servir."""
    if "e" not in foto or not foto.get("w"):
        return None
    altura = foto.get("alt_rel")
    if not isinstance(altura, (int, float)) or altura <= 1:
        return None
    if isinstance(foto.get("inclinacao"), (int, float)) and foto["inclinacao"] > -70:
        return None  # foto oblíqua: o modelo vertical não serve
    g = gsd_m(foto, altura)
    if not g:
        return None
    return g * escala, math.radians(foto.get("guinada", foto.get("guinada_voo", 0.0)) or 0.0)


def prever(foto, x, y, z, escala=1.0):
    """Onde o ponto (x, y) deve aparecer na foto: (u, v) em píxeis da imagem inteira, ou None.
    Modelo simples: câmara a apontar para baixo, rodada pela guinada do gimbal; 'escala' corrige o
    tamanho do pixel no chão (a altura da DJI é relativa à descolagem). Serve para escolher as fotos
    e pôr a vista no sítio certo; a marca é sempre o utilizador que a põe."""
    m = _modelo(foto, escala)
    if not m:
        return None
    g, psi = m
    dx, dy = x - foto["e"], y - foto["n"]
    frente = dx * math.sin(psi) + dy * math.cos(psi)
    direita = dx * math.cos(psi) - dy * math.sin(psi)
    return foto["w"] / 2 + direita / g, foto["h"] / 2 - frente / g


def _deslocamento(foto, u, v):
    """O contrário de prever() com escala 1: o vetor (dE, dN) da câmara ao ponto marcado em (u, v)."""
    m = _modelo(foto)
    if not m:
        return None
    g, psi = m
    direita, frente = (u - foto["w"] / 2) * g, (foto["h"] / 2 - v) * g
    return direita * math.cos(psi) + frente * math.sin(psi), -direita * math.sin(psi) + frente * math.cos(psi)


def modelo_marcas(fotos, marcas_por_ponto, pontos):
    """Correção da previsão aprendida com TODAS as marcas já feitas no voo.

    O GPS do drone (sem RTK) tem um desvio de alguns metros, e a altura é relativa à descolagem
    (escala errada); estes erros são quase iguais em todo o voo. Cada marca diz onde está o seu
    alvo no referencial do GPS das fotos. Com mínimos quadrados (E_i + s·d_i = P_ponto) estima-se:
      - s: a escala comum (precisa de 2 ou mais marcas em fotos diferentes);
      - P de cada ponto já marcado;
      - o desvio do GPS (P − coordenada de campo) em cada ponto marcado, que serve para prever os
        pontos ainda sem marcas (pesam mais os pontos marcados mais próximos)."""
    por_nome = {f["nome"]: f for f in fotos}
    obs = {}                                  # ponto -> [(E_foto, N_foto, dE, dN)]
    for num, marcas in marcas_por_ponto.items():
        for m in marcas:
            f = por_nome.get(m["foto"])
            d = _deslocamento(f, m["u"], m["v"]) if f else None
            if d:
                obs.setdefault(num, []).append((f["e"], f["n"], d[0], d[1]))
    if not obs:
        return None
    escala = 1.0
    n_obs = sum(len(o) for o in obs.values())
    if n_obs >= 2:
        import numpy as np

        nums = sorted(obs)
        A, b = [], []
        for k, num in enumerate(nums):
            for e, n, dx, dy in obs[num]:
                lx, ly = [0.0] * (2 * len(nums) + 1), [0.0] * (2 * len(nums) + 1)
                lx[2 * k], lx[-1] = 1.0, -dx
                ly[2 * k + 1], ly[-1] = 1.0, -dy
                A += [lx, ly]
                b += [e, n]
        A, b = np.array(A), np.array(b)
        # só se houver fotos a ver o mesmo alvo de sítios diferentes (senão escala e posição confundem-se)
        if A.shape[0] > A.shape[1] and np.linalg.cond(A) < 1e6:
            sol = np.linalg.lstsq(A, b, rcond=None)[0]
            if 0.6 <= sol[-1] <= 1.6:
                escala = float(sol[-1])
    por_ponto, desvios = {}, []
    for num, o in obs.items():
        pts = [(e, n, e + escala * dx, n + escala * dy) for e, n, dx, dy in o]
        por_ponto[num] = pts
        if num in pontos:
            mx, my = sum(p[2] for p in pts) / len(pts), sum(p[3] for p in pts) / len(pts)
            desvios.append((pontos[num]["x"], pontos[num]["y"], mx - pontos[num]["x"], my - pontos[num]["y"]))
    return {"escala": escala, "por_ponto": por_ponto, "desvios": desvios, "marcas": n_obs}


def _desvio_em(x, y, desvios):
    """Desvio do GPS das fotos no sítio (x, y): média dos pontos marcados, pesada pela distância."""
    sw = sx = sy = 0.0
    for px, py, dx, dy in desvios:
        w = 1.0 / ((x - px) ** 2 + (y - py) ** 2 + 100.0)
        sw, sx, sy = sw + w, sx + w * dx, sy + w * dy
    return (sx / sw, sy / sw) if sw else (0.0, 0.0)


def _alvo_para(foto, obs):
    """Posição do alvo a usar nesta foto: média das marcas pesada pela distância entre as câmaras."""
    sw = sx = sy = 0.0
    for e, n, x, y in obs:
        w = 1.0 / ((foto["e"] - e) ** 2 + (foto["n"] - n) ** 2 + 25.0)
        sw += w
        sx += w * x
        sy += w * y
    return sx / sw, sy / sw


def candidatas(q):
    """Fotos onde o ponto de apoio deve aparecer, das mais centradas para as da borda. Depois das
    primeiras marcas (deste ponto ou dos outros), a previsão vem delas (ver modelo_marcas) e não só do GPS."""
    pid, voo, num = str(q.get("projeto") or ""), str(q.get("voo") or ""), str(q.get("num") or "")
    v = ler_voo(pid, voo) if _valido(pid, voo) else None
    if not v:
        return 404, {"erro": idioma.t("Voo não encontrado.")}
    p = next((p for p in projeto_dados.ler_pontos(pid)["pontos"] if str(p["num"]) == num), None)
    if not p:
        return 404, {"erro": idioma.t("O ponto {num} não existe no projeto.", num=num)}
    todas = ler_apoio(pid, voo)["marcas"]
    marcadas = {m["foto"]: m for m in todas.get(num, [])}
    fotos_ok = [f for f in v["fotos"] if not f.get("excluida")]
    pontos = {str(q["num"]): q for q in projeto_dados.ler_pontos(pid)["pontos"]}
    mod = modelo_marcas(fotos_ok, todas, pontos)
    proprio = mod and mod["por_ponto"].get(num)
    desvio = _desvio_em(p["x"], p["y"], mod["desvios"]) if mod and not proprio and mod["desvios"] else (0.0, 0.0)
    escala = mod["escala"] if mod else 1.0
    lista = []
    for f in fotos_ok:
        if proprio and "e" in f:                       # este ponto já tem marcas: vem delas
            x, y = _alvo_para(f, proprio)
        else:                                          # ainda não: campo + desvio do GPS aprendido
            x, y = p["x"] + desvio[0], p["y"] + desvio[1]
        pr = prever(f, x, y, p["z"], escala)
        dentro = pr and -0.02 * f["w"] <= pr[0] <= 1.02 * f["w"] and -0.02 * f["h"] <= pr[1] <= 1.02 * f["h"]
        if dentro or f["nome"] in marcadas:
            centro = math.hypot(pr[0] / f["w"] - 0.5, pr[1] / f["h"] - 0.5) if pr else 1
            lista.append({"foto": f["nome"], "w": f["w"], "h": f["h"],
                          "u": round(pr[0], 1) if pr else None, "v": round(pr[1], 1) if pr else None,
                          "centro": round(centro, 3), "marca": marcadas.get(f["nome"])})
    lista.sort(key=lambda c: (c["marca"] is None, c["centro"]))
    info = {"fonte": "gps"}
    if mod:
        info = {"fonte": "marcas" if proprio else "outros_pontos", "marcas": len(proprio) if proprio else 0,
                "marcas_voo": mod["marcas"], "escala": round(escala, 3)}
        if proprio:
            mx = sum(q[2] for q in proprio) / len(proprio)
            my = sum(q[3] for q in proprio) / len(proprio)
            info["desvio_gps_m"] = round(math.hypot(mx - p["x"], my - p["y"]), 2)
        elif mod["desvios"]:
            info["desvio_gps_m"] = round(math.hypot(*desvio), 2)
    return 200, {"num": num, "ponto": {k: p[k] for k in ("x", "y", "z")} | {"desc": p.get("desc", "")},
                 "fotos": lista, "previsao": info}


def gerar_gcp(pid, voo, destino):
    """gcp_list.txt do ODM, só com os pontos de APOIO (os de verificação ficam de fora)."""
    v, ap = ler_voo(pid, voo), ler_apoio(pid, voo)
    pontos = {str(p["num"]): p for p in projeto_dados.ler_pontos(pid)["pontos"]}
    fotos_ok = {f["nome"] for f in v["fotos"] if not f.get("excluida")}
    linhas, usados = [f"EPSG:{v.get('epsg') or epsg_projeto(pid)}"], 0
    for a in ap["pontos"]:
        if a.get("papel") != "apoio" or a["num"] not in pontos:
            continue
        p = pontos[a["num"]]
        marcas = [m for m in ap["marcas"].get(a["num"], []) if m["foto"] in fotos_ok]
        if len(marcas) < 2:
            continue   # com uma só foto o ponto não ajuda e pode estragar o ajuste
        usados += 1
        for m in marcas:
            linhas.append(f"{p['x']:.3f} {p['y']:.3f} {p['z']:.3f} {m['u']:.2f} {m['v']:.2f} {m['foto']} {a['num']}")
    if usados:
        Path(destino).write_text("\n".join(linhas) + "\n", "utf-8")
    elif Path(destino).exists():
        Path(destino).unlink()
    return usados


# ---------------------------------------------------------------- imagens (miniaturas e recortes, pelo GDAL)
def _foto(pid, voo, nome):
    v = ler_voo(pid, voo) if _valido(pid, voo) else None
    if not v or not any(f["nome"] == nome for f in v["fotos"]):
        return None
    c = Path(v["pasta_fotos"]) / nome
    return c if c.is_file() else None


def _jpeg(ds, **kw):
    from osgeo import gdal

    nome = f"/vsimem/foto_{threading.get_ident()}_{time.monotonic_ns()}.jpg"
    try:
        gdal.Translate(nome, ds, format="JPEG", creationOptions=["QUALITY=85"], **kw)
        f = gdal.VSIFOpenL(nome, "rb")
        gdal.VSIFSeekL(f, 0, 2)
        n = gdal.VSIFTellL(f)
        gdal.VSIFSeekL(f, 0, 0)
        dados = gdal.VSIFReadL(1, n, f)
        gdal.VSIFCloseL(f)
        return dados
    finally:
        gdal.Unlink(nome)


def miniatura(q):
    pid, voo, nome = str(q.get("projeto") or ""), str(q.get("voo") or ""), Path(str(q.get("foto") or "")).name
    try:
        lado = max(64, min(int(q.get("lado") or 256), 2048))
    except ValueError:
        return 400, None
    c = _foto(pid, voo, nome)
    if not c:
        return 404, None
    cache = pasta_trabalho(pid, voo) / "miniaturas" / str(lado) / nome
    if cache.is_file() and cache.stat().st_mtime >= c.stat().st_mtime:
        return 200, cache.read_bytes()
    try:
        from osgeo import gdal

        ds = gdal.Open(str(c))
        w, h = ds.RasterXSize, ds.RasterYSize
        k = lado / max(w, h)
        dados = _jpeg(ds, width=max(1, round(w * k)), height=max(1, round(h * k)), bandList=[1, 2, 3],
                      resampleAlg="average")
    except Exception:
        return 500, None
    try:
        cache.parent.mkdir(parents=True, exist_ok=True)
        cache.write_bytes(dados)
    except OSError:
        pass
    return 200, dados


def recorte(q):
    """Parte da foto (em píxeis da imagem inteira) já à escala do ecrã: o visor pede só o que mostra."""
    pid, voo, nome = str(q.get("projeto") or ""), str(q.get("voo") or ""), Path(str(q.get("foto") or "")).name
    c = _foto(pid, voo, nome)
    if not c:
        return 404, None
    try:
        x0, y0, x1, y1 = (float(q[k]) for k in ("x0", "y0", "x1", "y1"))
        w, h = max(8, min(int(float(q["w"])), 3000)), max(8, min(int(float(q["h"])), 3000))
    except (KeyError, ValueError):
        return 400, None
    try:
        from osgeo import gdal

        ds = gdal.Open(str(c))
        W, H = ds.RasterXSize, ds.RasterYSize
        x0, y0 = max(0, x0), max(0, y0)
        x1, y1 = min(W, x1), min(H, y1)
        if x1 - x0 < 1 or y1 - y0 < 1:
            return 204, None
        # nunca aumentar acima de 1:1 aqui; o navegador amplia (assim vê-se o pixel real)
        k = min(w / (x1 - x0), h / (y1 - y0), 1.0)
        return 200, _jpeg(ds, srcWin=[x0, y0, x1 - x0, y1 - y0], width=max(1, round((x1 - x0) * k)),
                          height=max(1, round((y1 - y0) * k)), bandList=[1, 2, 3],
                          resampleAlg="average" if k < 1 else "nearest")
    except Exception:
        return 500, None


# ---------------------------------------------------------------- ODM: onde está e como se lança
def caminho_odm():
    config = ler_json(ARQ_CONFIG, {})
    c = config.get("odm")
    if c and Path(c).is_file():
        return c
    for c in ODM_PROCURAR:
        if c and Path(c).is_file():
            return c
    return None


def definir_odm(pedido):
    caminho = pedido.get("caminho")
    if not caminho:
        if not TRAVA_DIALOGO.acquire(blocking=False):
            return 409, {"erro": idioma.t("A janela de escolha já está aberta (veja a barra de tarefas).")}
        try:
            import tkinter as tk
            from tkinter import filedialog

            raiz = tk.Tk()
            raiz.withdraw()
            raiz.attributes("-topmost", True)
            caminho = filedialog.askopenfilename(parent=raiz, title="Onde está o run.bat do ODM?",
                                                 filetypes=[("run.bat do ODM", "run.bat"), ("Todos", "*.*")])
            raiz.destroy()
        finally:
            TRAVA_DIALOGO.release()
        if not caminho:
            return 200, {"cancelado": True}
    c = Path(str(caminho))
    if c.is_dir():
        c = c / "run.bat"
    if not c.is_file():
        return 400, {"erro": idioma.t("Não encontrei esse ficheiro. Escolha o run.bat da pasta onde o ODM foi instalado.")}
    config = ler_json(ARQ_CONFIG, {})
    config["odm"] = str(c)
    gravar_json(ARQ_CONFIG, config)
    return 200, {"ok": True, "caminho": str(c)}


def caminho_metashape():
    c = ler_json(ARQ_CONFIG, {}).get("metashape")
    if c and Path(c).is_file():
        return c
    for c in MS_PROCURAR:
        if c and Path(c).is_file():
            return c
    return None


def definir_metashape(pedido):
    caminho = pedido.get("caminho")
    if not caminho:
        if not TRAVA_DIALOGO.acquire(blocking=False):
            return 409, {"erro": idioma.t("A janela de escolha já está aberta (veja a barra de tarefas).")}
        try:
            import tkinter as tk
            from tkinter import filedialog

            raiz = tk.Tk()
            raiz.withdraw()
            raiz.attributes("-topmost", True)
            caminho = filedialog.askopenfilename(parent=raiz, title="Onde está o metashape.exe?",
                                                 filetypes=[("Metashape", "metashape.exe"), ("Todos", "*.*")])
            raiz.destroy()
        finally:
            TRAVA_DIALOGO.release()
        if not caminho:
            return 200, {"cancelado": True}
    c = Path(str(caminho))
    if c.is_dir():
        c = c / "metashape.exe"
    if not c.is_file():
        return 400, {"erro": idioma.t("Não encontrei esse ficheiro. Escolha o metashape.exe da pasta do Metashape Professional.")}
    config = ler_json(ARQ_CONFIG, {})
    config["metashape"] = str(c)
    gravar_json(ARQ_CONFIG, config)
    return 200, {"ok": True, "caminho": str(c)}


def montar_opcoes(v, fotos_n, pid=None):
    """Argumentos do ODM: perfil de qualidade, opções principais e "Todas as opções" (estas ganham)."""
    op, cam = v.get("opcoes") or {}, v.get("camara") or {}
    q = QUALIDADES.get(op.get("qualidade"), QUALIDADES["normal"])
    gsd = cam.get("gsd_cm") or 3.0
    try:
        orto = float(op.get("orto_cm") or max(round(gsd, 1), 1.0))
    except (TypeError, ValueError):
        orto = max(round(gsd, 1), 1.0)
    try:
        mds = float(op.get("mds_cm") or max(round(gsd * 2.5, 0), 5.0))
    except (TypeError, ValueError):
        mds = max(round(gsd * 2.5, 0), 5.0)
    valores = {"feature-quality": q["feature"], "pc-quality": q["pc"], **q.get("extra", {})}
    for o in ODM_OPCOES:                         # o que foi escolhido à mão ganha ao perfil
        x = (op.get("odm") or {}).get(o["nome"])
        if x not in (None, ""):
            valores[o["nome"]] = x
    args = ["--orthophoto-resolution", f"{orto:g}", "--dsm", "--dem-resolution", f"{mds:g}"]
    for o in ODM_OPCOES:
        if o["nome"] not in valores:
            continue
        x = valores[o["nome"]]
        if o["tipo"] == "sim":
            if x is True or str(x).lower() in ("1", "true", "sim"):
                args.append("--" + o["nome"])
        elif o["tipo"] == "voo":
            if pid and ID_VOO.match(str(x)):
                c = pasta_trabalho(pid, str(x)) / "cameras.json"
                if c.is_file():
                    args += ["--cameras", str(c)]
        else:
            args += ["--" + o["nome"], str(x)]
    if op.get("mdt", True):
        args.append("--dtm")
    if op.get("sem_modelo3d", True) and not valores.get("use-3dmesh"):
        args.append("--skip-3dmodel")
    if op.get("obturador", cam.get("obturador_rolante", False)):
        args.append("--rolling-shutter")
    nucleos = op.get("nucleos") or os.cpu_count() or 4
    args += ["--max-concurrency", str(int(nucleos))]
    extra = str(op.get("extra") or "").strip()   # para quem sabe: opções do ODM escritas à mão
    if extra:
        args += extra.split()
    return args

def preparar_imagens(pid, voo, v):
    """images\\ do ODM com ligações rígidas às fotos (não ocupam espaço). Noutro disco, copia."""
    pasta = pasta_trabalho(pid, voo) / "images"
    pasta.mkdir(parents=True, exist_ok=True)
    origem = Path(v["pasta_fotos"])
    querer = {f["nome"] for f in v["fotos"] if not f.get("excluida")}
    for f in pasta.iterdir():
        if f.name not in querer:
            f.unlink()
    copiadas = 0
    for nome in sorted(querer):
        destino = pasta / nome
        if destino.exists():
            continue
        try:
            os.link(origem / nome, destino)
        except OSError:
            shutil.copy2(origem / nome, destino)
            copiadas += 1
    return len(querer), copiadas


# ---------------------------------------------------------------- trabalhos em segundo plano (ODM e importação)
TRAVA = threading.Lock()
TRABALHO = {"estado": "livre"}


def estado_trabalho():
    with TRAVA:
        e = {k: v for k, v in TRABALHO.items() if k not in ("processo",)}
    if "inicio" in e:
        e["segundos"] = round((e.get("fim") or time.time()) - e["inicio"])
    return e


def _registo(linha):
    with TRAVA:
        TRABALHO.setdefault("saida", []).append(linha)
        TRABALHO["saida"] = TRABALHO["saida"][-40:]
        arq = TRABALHO.get("registo")
    if arq:
        try:
            with open(arq, "a", encoding="utf-8") as f:
                f.write(linha + "\n")
        except OSError:
            pass


def _progresso_etapa(nome):
    total = sum(p for _, _, p in ETAPAS)
    feito = 0
    for chave, rotulo, peso in ETAPAS:
        if chave == nome:
            return round(100 * feito / total), rotulo
        feito += peso
    return None, None


def _correr(comando, ao_ler=None, cwd=None, env_extra=None):
    """Corre um processo e passa cada linha para o registo. Devolve o código de saída."""
    ambiente = {**os.environ, "PYTHONIOENCODING": "utf-8", **(env_extra or {})}
    try:
        proc = subprocess.Popen(comando, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, cwd=cwd,
                                env=ambiente, **sem_janela())
    except OSError as e:
        _registo(f"Não foi possível arrancar: {e}")
        return -1
    with TRAVA:
        TRABALHO["processo"] = proc
    for bruta in proc.stdout:
        linha = bruta.decode("utf-8", "replace").rstrip()
        if not linha:
            continue
        _registo(linha)
        if ao_ler:
            ao_ler(linha)
    codigo = proc.wait()
    with TRAVA:
        TRABALHO.pop("processo", None)
    return codigo


def _iniciar(dados, alvo):
    with TRAVA:
        if TRABALHO.get("estado") == "a_processar":
            return 409, {"erro": idioma.t("Já há um trabalho de fotogrametria em curso. Espere terminar ou cancele.")}
        TRABALHO.clear()
        TRABALHO.update({"estado": "a_processar", "inicio": time.time(), "saida": [], "progresso": 0, **dados})
    threading.Thread(target=alvo, daemon=True).start()
    return 200, {"ok": True}


def _terminar(estado, **extra):
    with TRAVA:
        if TRABALHO.get("cancelar"):
            estado = "cancelado"
        TRABALHO.update({"estado": estado, "fim": time.time(), **extra})


def cancelar():
    with TRAVA:
        proc = TRABALHO.get("processo")
        if TRABALHO.get("estado") != "a_processar":
            return 200, {"ok": False}
        TRABALHO["cancelar"] = True
    if proc:
        if os.name == "nt":   # o run.bat lança uma árvore de processos: matar todos
            subprocess.run(["taskkill", "/PID", str(proc.pid), "/T", "/F"], capture_output=True, **sem_janela())
        else:
            proc.terminate()
    return 200, {"ok": True}


def limpar():
    with TRAVA:
        if TRABALHO.get("estado") != "a_processar":
            TRABALHO.clear()
            TRABALHO["estado"] = "livre"
    return 200, {"ok": True}


def iniciar_odm(pedido):
    pid, voo = str(pedido.get("projeto") or ""), str(pedido.get("voo") or "")
    v = ler_voo(pid, voo) if _valido(pid, voo) else None
    if not v:
        return 404, {"erro": idioma.t("Voo não encontrado.")}
    odm = caminho_odm()
    if not odm:
        return 400, {"erro": idioma.t("Não encontrei o ODM. Instale-o e indique onde está o run.bat (em Processar).")}
    if not Path(v["pasta_fotos"]).is_dir():
        return 400, {"erro": idioma.t("A pasta das fotos não está neste computador: {pasta_fotos}", pasta_fotos=v['pasta_fotos'])}
    n = sum(1 for f in v["fotos"] if not f.get("excluida"))
    if n < 5:
        return 400, {"erro": idioma.t("São precisas pelo menos 5 fotos.")}
    trabalho = pasta_trabalho(pid, voo)
    try:
        trabalho.mkdir(parents=True, exist_ok=True)
        livre = shutil.disk_usage(trabalho).free
    except OSError as e:
        return 500, {"erro": idioma.t("Não consigo criar a pasta de trabalho: {erro}", erro=e)}
    # o ODM costuma precisar de 5 a 15 vezes o tamanho das fotos; avisar abaixo de 4×
    tamanho = sum((Path(v["pasta_fotos"]) / f["nome"]).stat().st_size for f in v["fotos"]
                  if not f.get("excluida") and (Path(v["pasta_fotos"]) / f["nome"]).is_file())
    if livre < 4 * tamanho and not pedido.get("ignorar_espaco"):
        return 409, {"erro": idioma.t("Pouco espaço livre no disco ({livre} GB) para {fotos} GB de fotos. O ODM costuma precisar de 5 a 15 vezes isso.",
                                      livre=idioma.num(livre / 1e9, 0), fotos=idioma.num(tamanho / 1e9, 1)), "espaco": True}
    recomecar = bool(pedido.get("recomecar"))

    def correr():
        _registo(f"=== {agora()} · {v['nome']} · {n} fotos ===")
        try:
            total, copiadas = preparar_imagens(pid, voo, v)
            _registo(f"Fotos ligadas à pasta de trabalho: {total}" + (f" ({copiadas} copiadas: outro disco)" if copiadas else ""))
            gcps = gerar_gcp(pid, voo, trabalho / "gcp_list.txt")
            _registo(f"Pontos de apoio no gcp_list.txt: {gcps}" if gcps else
                     "Sem pontos de apoio marcados: a georreferência vem só do GPS das fotos.")
        except OSError as e:
            _registo(f"Erro a preparar o trabalho: {e}")
            _terminar("erro")
            return
        args = montar_opcoes(v, total, pid)
        if gcps:
            args += ["--gcp", str(sem_espacos(trabalho, pid, voo) / "gcp_list.txt")]
        if recomecar:
            args.append("--rerun-all")
        pasta_odm = sem_espacos(trabalho, pid, voo)
        if pasta_odm != trabalho:
            _registo(f"A pasta do projeto tem espaços: o ODM trabalha em {pasta_odm} (ligação para {trabalho})")
        if odm.lower().endswith(".bat"):
            # cmd /s /c "…": tira só as aspas de fora, por isso aguenta caminhos com espaços
            comando = 'cmd.exe /s /c "' + subprocess.list2cmdline([odm, str(pasta_odm), *args]) + '"'
            if " " in str(pasta_odm):
                _registo("Aviso: a pasta de trabalho tem espaços; se o ODM falhar logo no início, "
                         "escolha outra em config.json (\"trabalho_foto\").")
        else:                      # um executável ou script que aceita o mesmo (testes, WSL...)
            comando = [odm, str(pasta_odm), *args]
        _registo("ODM: " + (comando if isinstance(comando, str) else subprocess.list2cmdline(comando)))
        terminou = {"ok": False}

        def ao_ler(linha):
            m = re.search(r"Running (\w+) stage", linha)
            if m:
                pct, rotulo = _progresso_etapa(m.group(1))
                if pct is not None:
                    with TRAVA:
                        TRABALHO.update({"progresso": pct, "etapa": rotulo})
            if "ODM app finished" in linha:
                terminou["ok"] = True
            if "[ERROR]" in linha:
                with TRAVA:
                    TRABALHO["ultimo_erro"] = linha.split("[ERROR]", 1)[1].strip()[:300]

        codigo = _correr(comando, ao_ler, cwd=str(Path(odm).parent))
        r = resultados(pid, voo)
        # no Windows o código de saída do run.bat nem sempre chega cá: conta o que ficou no disco
        if (terminou["ok"] or codigo == 0) and (r.get("nuvem") or r.get("ortofoto")):
            _terminar("concluido", progresso=100, etapa="Concluído")
        else:
            _terminar("erro")

    return _iniciar({"acao": "odm", "projeto": pid, "voo": voo, "nome": v["nome"],
                     "registo": str(trabalho / "consultop_odm.log")}, correr)


def iniciar_processar(pedido):
    """Processar com o motor escolhido no voo (ODM por defeito)."""
    pid, voo = str(pedido.get("projeto") or ""), str(pedido.get("voo") or "")
    v = ler_voo(pid, voo) if _valido(pid, voo) else None
    if v and (v.get("opcoes") or {}).get("motor") == "metashape":
        return iniciar_metashape(pedido)
    return iniciar_odm(pedido)


def iniciar_metashape(pedido):
    pid, voo = str(pedido.get("projeto") or ""), str(pedido.get("voo") or "")
    v = ler_voo(pid, voo) if _valido(pid, voo) else None
    if not v:
        return 404, {"erro": idioma.t("Voo não encontrado.")}
    ms = caminho_metashape()
    if not ms:
        return 400, {"erro": idioma.t("Não encontrei o Metashape. Indique onde está o metashape.exe (em Processar).")}
    pasta_fotos = Path(v["pasta_fotos"])
    if not pasta_fotos.is_dir():
        return 400, {"erro": idioma.t("A pasta das fotos não está neste computador: {pasta_fotos}", pasta_fotos=v['pasta_fotos'])}
    fotos = [f for f in v["fotos"] if not f.get("excluida")]
    if len(fotos) < 5:
        return 400, {"erro": idioma.t("São precisas pelo menos 5 fotos.")}
    saida = pasta_trabalho(pid, voo) / "metashape"
    if pedido.get("recomecar") and saida.is_dir():
        shutil.rmtree(saida, ignore_errors=True)
    saida.mkdir(parents=True, exist_ok=True)
    for velho in ("progresso.json", "erros.json", "metashape.log"):
        (saida / velho).unlink(missing_ok=True)
    op = v.get("opcoes") or {}
    msop = {o["nome"]: o["padrao"] for o in MS_OPCOES}
    msop.update({k: x for k, x in (op.get("ms") or {}).items() if x not in (None, "")})
    msop.update(obturador=bool(op.get("obturador", (v.get("camara") or {}).get("obturador_rolante"))),
                orto_cm=op.get("orto_cm"), mds_cm=op.get("mds_cm"))
    # precisões: 0 ou negativas dão pesos infinitos no Metashape ("Infinite values in transform")
    for o in MS_OPCOES:
        if o["nome"] in ("gcp_xy", "gcp_z", "marca_px", "gps_xy", "gps_z", "limpar_px"):
            try:
                x = float(msop.get(o["nome"]))
                if not math.isfinite(x) or x <= 0:
                    raise ValueError
            except (TypeError, ValueError):
                msop[o["nome"]] = o["padrao"]
    ap, pontos = ler_apoio(pid, voo), {str(p["num"]): p for p in projeto_dados.ler_pontos(pid)["pontos"]}
    nomes_ok = {f["nome"] for f in fotos}
    marcadores = []
    for a in ap["pontos"]:
        p = pontos.get(a["num"])
        marcas = [m for m in ap["marcas"].get(a["num"], []) if m["foto"] in nomes_ok]
        if p and marcas:
            marcadores.append({"num": a["num"], "papel": a["papel"], "x": p["x"], "y": p["y"], "z": p["z"],
                               "marcas": [{"foto": m["foto"], "u": m["u"], "v": m["v"]} for m in marcas]})
    job = {"versao": 1, "nome": v["nome"], "epsg": int(v.get("epsg") or epsg_projeto(pid)), "saida": str(saida),
           "fotos": [str(pasta_fotos / f["nome"]) for f in fotos], "marcadores": marcadores, "opcoes": msop,
           # posição das fotos já no sistema do projeto; a altitude é a absoluta da DJI (a da EXIF se faltar)
           "camaras": {f["nome"]: {"e": f.get("e"), "n": f.get("n"), "alt": f.get("alt_abs", f.get("alt")),
                                   "rtk": f.get("rtk")} for f in fotos
                       if all(isinstance(f.get(k), (int, float)) and math.isfinite(f.get(k))
                              for k in ("e", "n")) and isinstance(f.get("alt_abs", f.get("alt")), (int, float))
                       and math.isfinite(f.get("alt_abs", f.get("alt")))}}
    arq_job = saida / "trabalho.json"
    gravar_json(arq_job, job)
    script = PASTA_APP / "motor_metashape.py"
    if ms.lower().endswith("metashape.exe"):
        # No Windows o Metashape só tem o modo de janela do Qt ("-platform offscreen" não existe lá):
        # abre-se minimizado (ver abaixo) e o script fecha-o no fim (Metashape.app.quit()).
        comando = [ms, "-r", str(script), str(arq_job)]
    else:                        # um python com o módulo Metashape instalado (ou o simulador dos testes)
        comando = [ms, str(script), str(arq_job)]

    def correr():
        _registo(f"=== {agora()} · {v['nome']} · Metashape · {len(fotos)} fotos · {len(marcadores)} marcadores ===")
        _registo("Metashape: " + subprocess.list2cmdline(comando))
        ambiente = {**os.environ, "CONSULTOP_TRABALHO": str(arq_job), "PYTHONIOENCODING": "utf-8"}
        extra = sem_janela()
        if os.name == "nt" and comando[0].lower().endswith("metashape.exe"):
            extra = {}
            info = subprocess.STARTUPINFO()          # pedir ao Windows a janela minimizada e sem roubar o foco
            info.dwFlags |= subprocess.STARTF_USESHOWWINDOW
            info.wShowWindow = 7                     # SW_SHOWMINNOACTIVE
            extra["startupinfo"] = info
        try:
            proc = subprocess.Popen(comando, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                    cwd=str(saida), env=ambiente, **extra)
        except OSError as e:
            _registo(f"Não foi possível arrancar o Metashape: {e}")
            _terminar("erro")
            return
        with TRAVA:
            TRABALHO["processo"] = proc
        log, pos = saida / "metashape.log", 0
        while True:
            fim = proc.poll() is not None
            if log.is_file():                      # mensagens novas do motor
                with open(log, "r", encoding="utf-8", errors="replace") as f:
                    f.seek(pos)
                    novo = f.read()
                    pos = f.tell()
                for linha in novo.splitlines():
                    if linha.strip():
                        _registo(linha)
            est = ler_json(saida / "progresso.json", {})
            if est:
                with TRAVA:
                    TRABALHO.update(progresso=est.get("progresso", 0), etapa=est.get("etapa"))
                    if est.get("erro"):
                        TRABALHO["ultimo_erro"] = est["erro"][:300]
            if fim:
                break
            time.sleep(1.5)
        with TRAVA:
            TRABALHO.pop("processo", None)
        est = ler_json(saida / "progresso.json", {})
        if est.get("estado") == "concluido":
            _terminar("concluido", progresso=100, etapa=est.get("etapa") or "Concluído")
        else:
            if not est:
                _registo("O Metashape terminou sem dar notícias: verifique se está ativado e se abre normalmente.")
            _terminar("erro")

    return _iniciar({"acao": "metashape", "projeto": pid, "voo": voo, "nome": v["nome"],
                     "registo": str(saida / "consultop.log")}, correr)


# ---------------------------------------------------------------- resultados e importação para o projeto
SAIDAS_ODM = {
    "nuvem": "odm_georeferencing/odm_georeferenced_model.laz",
    "ortofoto": "odm_orthophoto/odm_orthophoto.tif",
    "mds": "odm_dem/dsm.tif",
    "mdt": "odm_dem/dtm.tif",
    "relatorio": "odm_report/report.pdf",
}


def estatisticas_odm(pid, voo):
    """O que o ODM diz do seu ajuste (opensfm/stats/stats.json): fotos alinhadas e resíduos
    nos pontos de apoio e no GPS. Serve para separar 'ajuste mau' de 'MDS mau'."""
    arq = pasta_trabalho(pid, voo) / "opensfm" / "stats" / "stats.json"
    ms = pasta_trabalho(pid, voo) / "metashape" / "erros.json"
    if ms.is_file() and (not arq.is_file() or ms.stat().st_mtime >= arq.stat().st_mtime):
        e = ler_json(ms, None)
        if isinstance(e, dict):
            return {"motor": "metashape", **e}
    d = ler_json(arq, None)
    if not isinstance(d, dict):
        return None
    out = {}
    rec = d.get("reconstruction_statistics") or {}
    for chave, rot in (("reconstructed_shots_count", "fotos_alinhadas"), ("initial_shots_count", "fotos_total"),
                       ("reconstructed_points_count", "pontos_esparsos")):
        if isinstance(rec.get(chave), (int, float)):
            out[rot] = rec[chave]

    def erros(bloco):
        if not isinstance(bloco, dict) or not bloco:
            return None
        e = {}
        err = bloco.get("error") or {}
        for k in ("x", "y", "z"):
            if isinstance(err.get(k), (int, float)):
                e[k] = round(float(err[k]), 3)
        for k in ("average_error", "ce90", "le90"):
            if isinstance(bloco.get(k), (int, float)):
                e[k] = round(float(bloco[k]), 3)
        return e or None
    for chave, rot in (("gcp_errors", "apoio"), ("gps_errors", "gps")):
        e = erros(d.get(chave))
        if e:
            out[rot] = e
    return out or None


SAIDAS_MS = {
    "nuvem": "metashape/nuvem.laz",
    "ortofoto": "metashape/ortomosaico.tif",
    "mds": "metashape/mds.tif",
    "relatorio": "metashape/relatorio.pdf",
}


def resultados(pid, voo):
    """Resultados do motor usado por último (ODM ou Metashape): não se misturam os dois."""
    t = pasta_trabalho(pid, voo)
    por_motor = {}
    for motor, saidas in (("ODM", SAIDAS_ODM), ("Metashape", SAIDAS_MS)):
        fs = {k: t / rel for k, rel in saidas.items() if (t / rel).is_file()}
        if fs:
            por_motor[motor] = (max(f.stat().st_mtime for f in fs.values()), fs)
    out = {}
    if por_motor:
        motor = max(por_motor, key=lambda m: por_motor[m][0])
        for k, f in por_motor[motor][1].items():
            out[k] = {"caminho": str(f), "mb": round(f.stat().st_size / 1e6, 1), "motor": motor,
                      "data": datetime.fromtimestamp(f.stat().st_mtime).isoformat(timespec="minutes")}
    imp = ler_json(pasta_voo(pid, voo) / "importado.json", {}) if projeto_dados.existe(pid) else {}
    if imp:
        out["importado"] = imp
    return out


def _sistema_raster(caminho):
    from osgeo import gdal

    ds = gdal.Open(str(caminho))
    return ds.GetProjection() if ds else ""


def _raster_para(caminho, epsg, destino):
    """Copia (ou reprojeta) um GeoTIFF do ODM para o sistema do projeto, em mosaicos com reduções."""
    from osgeo import gdal

    destino.parent.mkdir(parents=True, exist_ok=True)
    tmp = destino.with_name(destino.stem + ".a_gravar.tif")
    src = gdal.Open(str(caminho))
    opcoes = ["TILED=YES", "COMPRESS=DEFLATE", "BIGTIFF=IF_SAFER", "NUM_THREADS=ALL_CPUS"]
    if mesmo_sistema(src.GetProjection(), epsg):
        gdal.Translate(str(tmp), src, format="GTiff", creationOptions=opcoes)
    else:
        e_dem = src.RasterCount == 1
        gdal.Warp(str(tmp), src, format="GTiff", dstSRS=f"EPSG:{epsg}", creationOptions=opcoes,
                  resampleAlg="bilinear", multithread=True,
                  dstNodata=src.GetRasterBand(1).GetNoDataValue() if e_dem else None)
    src = None
    ds = gdal.Open(str(tmp), gdal.GA_Update)
    ds.BuildOverviews("AVERAGE", [2, 4, 8, 16, 32, 64])
    ds = None
    os.replace(tmp, destino)
    return destino


def _sistema_nuvem(caminho):
    import pdal

    p = pdal.Pipeline(json.dumps({"pipeline": [{"type": "readers.las", "filename": str(caminho), "count": 1}]}))
    p.execute()
    md = p.metadata
    md = json.loads(md) if isinstance(md, str) else md
    r = md.get("metadata", md).get("readers.las", {})
    if isinstance(r, list):
        r = r[0]
    srs = r.get("srs") or {}
    return srs.get("wkt") or srs.get("compoundwkt") or r.get("comp_spatialreference") or r.get("spatialreference") or ""


def _nome_nuvem_livre(base):
    from processar import nome_seguro

    base = nome_seguro(base)
    nome, k = base, 2
    while projeto_dados.resolver_dado(f"{nome}.copc.laz").exists():
        nome, k = f"{base}_{k}", k + 1
    return nome


def amostrar_raster(caminho, pontos):
    """Valor do raster (banda 1) em cada (x, y), ou None fora dele / sem dados."""
    from osgeo import gdal

    ds = gdal.Open(str(caminho))
    gt = ds.GetGeoTransform()
    b = ds.GetRasterBand(1)
    nd = b.GetNoDataValue()
    out = []
    for x, y in pontos:
        px = int((x - gt[0]) / gt[1])
        py = int((y - gt[3]) / gt[5])
        if not (0 <= px < ds.RasterXSize and 0 <= py < ds.RasterYSize):
            out.append(None)
            continue
        janela = b.ReadAsArray(max(0, px - 1), max(0, py - 1),
                               min(3, ds.RasterXSize - max(0, px - 1)), min(3, ds.RasterYSize - max(0, py - 1)))
        vals = [float(v) for v in janela.ravel() if nd is None or abs(float(v) - nd) > 1e-6]
        vals.sort()
        out.append(vals[len(vals) // 2] if vals else None)   # mediana de 3×3: menos ruído que um pixel só
    return out


def cota_nuvem(nuvem, pontos, raio=0.10):
    """Mediana das cotas da nuvem num círculo de 'raio' m à volta de cada (x, y); se houver poucos
    pontos (nuvem rala), alarga para 0,25 m e depois 0,5 m."""
    import numpy as np
    import pdal

    out = []
    for x, y in pontos:
        z = None
        for r in (raio, 0.25, 0.5):
            p = pdal.Pipeline(json.dumps({"pipeline": [{"type": "readers.copc", "filename": str(nuvem),
                                                       "bounds": f"([{x - r},{x + r}],[{y - r},{y + r}])"}]}))
            p.execute()
            a = p.arrays[0] if p.arrays else None
            if a is not None and len(a):
                d = (a["X"] - x) ** 2 + (a["Y"] - y) ** 2 <= r * r
                if d.sum() >= 5:
                    z = float(np.median(a["Z"][d]))
                    break
        out.append(z)
    return out


def avaliar_qualidade(pid, voo, mds, nuvem=None):
    """Cotas dos pontos de apoio e de verificação comparadas com o MDS e, se houver, com a nuvem
    densa (mediana dos pontos a 10 cm do alvo: não depende da interpolação do MDS).
    Só a altimetria: a planimetria pede marcar os pontos na ortofoto (fica para depois)."""
    ap = ler_apoio(pid, voo)
    pontos = {str(p["num"]): p for p in projeto_dados.ler_pontos(pid)["pontos"]}
    lista = [(a, pontos[a["num"]]) for a in ap["pontos"] if a["num"] in pontos]
    if not lista or not ((mds and Path(mds).is_file()) or (nuvem and Path(nuvem).is_file())):
        return None
    xy = [(p["x"], p["y"]) for _, p in lista]
    zs = amostrar_raster(mds, xy) if mds and Path(mds).is_file() else [None] * len(lista)
    try:
        zn = cota_nuvem(nuvem, xy) if nuvem and Path(nuvem).is_file() else [None] * len(lista)
    except Exception:
        zn = [None] * len(lista)
    linhas = []
    for (a, p), zm, zc in zip(lista, zs, zn):
        linhas.append({"num": a["num"], "papel": a["papel"], "desc": p.get("desc", ""), "z": p["z"],
                       "z_mds": round(zm, 3) if zm is not None else None,
                       "dz": round(zm - p["z"], 3) if zm is not None else None,
                       "z_nuvem": round(zc, 3) if zc is not None else None,
                       "dz_nuvem": round(zc - p["z"], 3) if zc is not None else None,
                       "marcas": len(ap["marcas"].get(a["num"], []))})

    def estat(papel, campo="dz"):
        d = [l[campo] for l in linhas if l["papel"] == papel and l[campo] is not None]
        if not d:
            return None
        media = sum(d) / len(d)
        return {"n": len(d), "media": round(media, 3), "rmse": round(math.sqrt(sum(x * x for x in d) / len(d)), 3),
                "max": round(max(d, key=abs), 3)}
    q = {"calculado_em": agora(), "mds": str(mds or ""), "nuvem": str(nuvem or ""), "pontos": linhas,
         "apoio": estat("apoio"), "verificacao": estat("verificacao"),
         "apoio_nuvem": estat("apoio", "dz_nuvem"), "verificacao_nuvem": estat("verificacao", "dz_nuvem")}
    gravar_json(pasta_voo(pid, voo) / "qualidade.json", q)
    return q

def iniciar_importar(pedido):
    pid, voo = str(pedido.get("projeto") or ""), str(pedido.get("voo") or "")
    v = ler_voo(pid, voo) if _valido(pid, voo) else None
    if not v:
        return 404, {"erro": idioma.t("Voo não encontrado.")}
    r = resultados(pid, voo)
    querer = {k: bool(pedido.get(k)) and k in r for k in ("nuvem", "ortofoto", "mds", "mdt")}
    if not any(querer.values()):
        return 400, {"erro": idioma.t("Não há resultados do ODM para trazer (ou nada foi escolhido).")}
    epsg = int(v.get("epsg") or epsg_projeto(pid))
    trabalho = pasta_trabalho(pid, voo)
    saidas = pasta_saidas_foto(pid)

    def correr():
        imp = ler_json(pasta_voo(pid, voo) / "importado.json", {})
        try:
            passos = [k for k, s in querer.items() if s]
            for i, k in enumerate(passos):
                with TRAVA:
                    TRABALHO["progresso"] = round(100 * i / len(passos))
                if k in ("ortofoto", "mds", "mdt"):
                    rot = {"ortofoto": "a ortofoto", "mds": "o MDS", "mdt": "o MDT"}[k]
                    with TRAVA:
                        TRABALHO["etapa"] = idioma.t("A passar {nome} para EPSG:{epsg}", nome=rot, epsg=epsg)
                    _registo(f"A preparar {rot} (EPSG:{epsg}, com reduções para ver depressa)...")
                    destino = _raster_para(r[k]["caminho"], epsg, saidas / f"{voo}_{k}.tif")
                    imp[k] = {"caminho": str(destino), "em": agora()}
                    _registo(f"  {destino}")
                    if k == "ortofoto":
                        import topo_api

                        c = topo_api.contexto({"projeto": pid})
                        cod, resp = topo_api.definir_ortofoto(c, str(destino))
                        _registo("  Ortofoto ligada à Superfície do projeto." if cod == 200 else f"  Ortofoto: {resp.get('erro')}")
                elif k == "nuvem":
                    with TRAVA:
                        TRABALHO["etapa"] = idioma.t("Nuvem: sistema de coordenadas")
                    entrada = Path(r["nuvem"]["caminho"])
                    _registo(f"Nuvem do {r['nuvem'].get('motor', 'ODM')}: {entrada.name}")
                    srs = _sistema_nuvem(entrada)
                    if not mesmo_sistema(srs, epsg):
                        import pdal

                        _registo(f"A nuvem do ODM não está em EPSG:{epsg}: a reprojetar...")
                        saida = trabalho / f"consultop_nuvem_{epsg}.laz"
                        pdal.Pipeline(json.dumps({"pipeline": [
                            {"type": "readers.las", "filename": str(entrada)},
                            {"type": "filters.reprojection", "out_srs": f"EPSG:{epsg}"},
                            {"type": "writers.las", "filename": str(saida), "compression": True,
                             "a_srs": f"EPSG:{epsg}", "scale_x": 0.001, "scale_y": 0.001, "scale_z": 0.001,
                             "offset_x": "auto", "offset_y": "auto", "offset_z": "auto", "forward": "all"}]})).execute()
                        entrada = saida
                    nome = imp.get("nuvem", {}).get("nome") if pedido.get("substituir") else None
                    nome = nome or _nome_nuvem_livre(f"{voo}_foto")
                    with TRAVA:
                        TRABALHO["etapa"] = idioma.t("Nuvem: solo e COPC")
                    _registo(f"Nuvem {nome}: classificar o solo e gravar em COPC (como em Nuvens > Processar)...")
                    destino_nuvens = projeto_dados.pasta_nuvens(pid)
                    destino_nuvens.mkdir(parents=True, exist_ok=True)
                    cod = _correr([python_consola(), "-u", str(PASTA_APP / "processar.py"), str(entrada),
                                   "--tipo", "drone", "--nome", nome, "--epsg", str(epsg), "--pasta", str(destino_nuvens)])
                    projeto_dados.limpar_cache_dados()
                    with TRAVA:
                        if TRABALHO.get("cancelar"):
                            break
                    if cod != 0 or not projeto_dados.resolver_dado(f"{nome}.copc.laz").is_file():
                        raise RuntimeError(idioma.t("o processamento da nuvem não terminou bem (ver o registo acima)"))
                    projeto_dados.limpar_cache_dados()
                    acrescentar_nuvem(pid, f"{nome}.copc.laz")
                    imp["nuvem"] = {"nome": nome, "em": agora()}
                    _registo(f"  Nuvem {nome}.copc.laz acrescentada ao projeto.")
            gravar_json(pasta_voo(pid, voo) / "importado.json", imp)
            mds = imp.get("mds", {}).get("caminho") or (r.get("mds") or {}).get("caminho")
            if mds and not mesmo_sistema(_sistema_raster(mds), epsg):
                mds = None   # o MDS em bruto do ODM noutro sistema não serve para comparar
            nuv = imp.get("nuvem", {}).get("nome")
            nuv = projeto_dados.resolver_dado(f"{nuv}.copc.laz") if nuv else None
            q = avaliar_qualidade(pid, voo, mds, nuv) if (mds or nuv) else None
            if q:
                for papel, rot in (("apoio", "apoio"), ("verificacao", "verificação")):
                    if q.get(papel):
                        _registo(f"Cotas no MDS, pontos de {rot}: {q[papel]['n']} pts, média {q[papel]['media']:+.3f} m, "
                                 f"EMQ {q[papel]['rmse']:.3f} m")
            _terminar("concluido", progresso=100, etapa="Concluído")
        except Exception as e:
            _registo(f"Erro: {e}")
            gravar_json(pasta_voo(pid, voo) / "importado.json", imp)
            _terminar("erro", ultimo_erro=str(e))

    return _iniciar({"acao": "importar", "projeto": pid, "voo": voo, "nome": v["nome"],
                     "registo": str(trabalho / "consultop_importar.log")}, correr)


def iniciar_ortomosaico(pedido):
    """Ortomosaico para entregar: GeoTIFF (com .tfw), folhas JPEG com .jgw e um DXF que as põe no
    sítio (para o ZWCAD), e KMZ para o Google Earth. Sempre no sistema do projeto."""
    pid, voo = str(pedido.get("projeto") or ""), str(pedido.get("voo") or "")
    v = ler_voo(pid, voo) if _valido(pid, voo) else None
    if not v:
        return 404, {"erro": idioma.t("Voo não encontrado.")}
    imp = ler_json(pasta_voo(pid, voo) / "importado.json", {})
    fonte = (imp.get("ortofoto") or {}).get("caminho") or (resultados(pid, voo).get("ortofoto") or {}).get("caminho")
    if not fonte or not Path(fonte).is_file():
        return 400, {"erro": idioma.t("Ainda não há ortomosaico deste voo. Processe o voo primeiro.")}
    formatos = {k: bool(pedido.get(k)) for k in ("geotiff", "folhas", "kmz")}
    if not any(formatos.values()):
        return 400, {"erro": idioma.t("Escolha pelo menos um formato.")}
    try:
        res_cm = float(pedido.get("resolucao_cm") or 0)
        folha_m = float(pedido.get("folha_m") or 200)
    except (TypeError, ValueError):
        return 400, {"erro": idioma.t("Resolução ou tamanho da folha inválidos.")}
    epsg = int(v.get("epsg") or epsg_projeto(pid))
    destino = pasta_saidas_foto(pid) / f"{voo}_ortomosaico"

    def correr():
        from osgeo import gdal

        gdal.UseExceptions()
        feitos = []
        try:
            destino.mkdir(parents=True, exist_ok=True)
            src = gdal.Open(str(fonte))
            res_orig = abs(src.GetGeoTransform()[1])
            res = res_cm / 100 if res_cm > 0 else res_orig
            _registo(f"Ortomosaico de {Path(fonte).name}: {src.RasterXSize} × {src.RasterYSize} px a {res_orig * 100:.1f} cm; "
                     f"saída a {res * 100:.1f} cm em EPSG:{epsg}")
            # base: VRT no sistema do projeto e na resolução pedida (nada é escrito no disco ainda)
            vrt = f"/vsimem/orto_{voo}.vrt"
            gdal.Warp(vrt, src, format="VRT", dstSRS=f"EPSG:{epsg}", xRes=res, yRes=res,
                      resampleAlg="average" if res > res_orig * 1.01 else "bilinear",
                      dstAlpha=src.RasterCount < 4, targetAlignedPixels=True)
            base = gdal.Open(vrt)
            gt, W, H = base.GetGeoTransform(), base.RasterXSize, base.RasterYSize
            passos = sum(formatos.values())
            feito = 0
            if formatos["geotiff"]:
                with TRAVA:
                    TRABALHO.update(etapa="GeoTIFF", progresso=round(100 * feito / passos))
                tif = destino / f"{voo}_ortomosaico.tif"
                gdal.SetConfigOption("GDAL_TIFF_INTERNAL_MASK", "YES")
                gdal.Translate(str(tif), base, format="GTiff", bandList=[1, 2, 3], maskBand=4,
                               # IF_NEEDED: com compressão fica TIFF clássico (o BigTIFF não abre no AutoCAD/Civil 3D)
                               creationOptions=["TILED=YES", "COMPRESS=JPEG", "PHOTOMETRIC=YCBCR", "JPEG_QUALITY=90",
                                                "BIGTIFF=IF_NEEDED", "TFW=YES", "NUM_THREADS=ALL_CPUS"])
                ds = gdal.Open(str(tif), gdal.GA_Update)
                ds.BuildOverviews("AVERAGE", [2, 4, 8, 16, 32, 64])
                ds = None
                feitos.append(str(tif))
                _registo(f"  GeoTIFF: {tif.name} (+ .tfw)")
                feito += 1
            if formatos["folhas"]:
                import ezdxf
                import numpy as np

                pasta_f = destino / "folhas"
                pasta_f.mkdir(exist_ok=True)
                lado_px = max(256, min(int(round(folha_m / res)), 10000))
                lado_m = lado_px * res
                x0, y1 = gt[0], gt[3]
                nx, ny = math.ceil(W / lado_px), math.ceil(H / lado_px)
                doc = ezdxf.new("R2010")
                doc.layers.add("ORTOMOSAICO")
                msp = doc.modelspace()
                n = 0
                for j in range(ny):
                    for i in range(nx):
                        with TRAVA:
                            if TRABALHO.get("cancelar"):
                                raise RuntimeError(idioma.t("cancelado"))
                        xo, yo = i * lado_px, j * lado_px
                        w, h = min(lado_px, W - xo), min(lado_px, H - yo)
                        alfa = base.GetRasterBand(4).ReadAsArray(xo, yo, w, h, buf_xsize=min(w, 64), buf_ysize=min(h, 64))
                        if alfa is None or alfa.max() == 0:
                            continue          # folha vazia (fora da zona voada)
                        rgb = base.ReadAsArray(xo, yo, w, h, band_list=[1, 2, 3, 4])
                        fora = rgb[3] == 0
                        for b in range(3):    # fora da zona voada: branco (melhor no CAD que preto)
                            rgb[b][fora] = 255
                        nome = f"{voo}_L{j + 1:02d}_C{i + 1:02d}.jpg"
                        mem = gdal.GetDriverByName("MEM").Create("", w, h, 3, gdal.GDT_Byte)
                        for b in range(3):
                            mem.GetRasterBand(b + 1).WriteArray(rgb[b])
                        gdal.GetDriverByName("JPEG").CreateCopy(str(pasta_f / nome), mem, options=["QUALITY=90"])
                        mem = None
                        ux, uy = x0 + xo * res, y1 - yo * res          # canto superior esquerdo da folha
                        (pasta_f / (nome[:-4] + ".jgw")).write_text(
                            f"{res:.6f}\n0\n0\n{-res:.6f}\n{ux + res / 2:.4f}\n{uy - res / 2:.4f}\n", "ascii")
                        img = doc.add_image_def(filename=nome, size_in_pixel=(w, h))
                        msp.add_image(img, insert=(ux, uy - h * res), size_in_units=(w * res, h * res),
                                      dxfattribs={"layer": "ORTOMOSAICO"})
                        n += 1
                        with TRAVA:
                            TRABALHO.update(etapa=f"Folhas: {n}", progresso=round(100 * (feito + (j * nx + i + 1) / (nx * ny)) / passos))
                dxf = pasta_f / f"{voo}_ortomosaico.dxf"
                doc.saveas(str(dxf))
                feitos.append(str(dxf))
                _registo(f"  Folhas: {n} JPEG de {lado_m:.0f} m (+ .jgw) e {dxf.name} com as imagens no sítio")
                feito += 1
            if formatos["kmz"]:
                with TRAVA:
                    TRABALHO.update(etapa="KMZ (Google Earth)", progresso=round(100 * feito / passos))
                kmz = destino / f"{voo}_ortomosaico.kmz"
                geo = f"/vsimem/orto_{voo}_4326.vrt"
                gdal.Warp(geo, base, format="VRT", dstSRS="EPSG:4326")
                gdal.Translate(str(kmz), geo, format="KMLSUPEROVERLAY", creationOptions=["FORMAT=AUTO"])
                gdal.Unlink(geo)
                feitos.append(str(kmz))
                _registo(f"  KMZ: {kmz.name}")
                feito += 1
            base = None
            gdal.Unlink(vrt)
            gravar_json(pasta_voo(pid, voo) / "ortomosaico.json",
                        {"em": agora(), "pasta": str(destino), "ficheiros": feitos, "resolucao_cm": round(res * 100, 2)})
            _terminar("concluido", progresso=100, etapa="Concluído")
        except Exception as e:
            _registo(f"Erro: {e}")
            _terminar("erro", ultimo_erro=str(e))

    return _iniciar({"acao": "ortomosaico", "projeto": pid, "voo": voo, "nome": v["nome"],
                     "registo": str(pasta_trabalho(pid, voo) / "consultop_ortomosaico.log")}, correr)


def acrescentar_nuvem(pid, nuvem):
    """Põe a nuvem nova no fim das camadas do projeto, com a origem Drone para os pontos pickados."""
    arq = projeto_dados.arq(pid, "projeto")
    p = ler_json(arq, {})
    if nuvem not in p.get("nuvens", []):
        p.setdefault("nuvens", []).append(nuvem)
    p["atualizado_em"] = agora()
    gravar_json(arq, p)
    d = projeto_dados.ler_pontos(pid)
    if nuvem not in d["origens"]:
        d["origens"][nuvem] = projeto_dados.origem_pelo_tipo(nuvem) or "Drone"
        projeto_dados.gravar_pontos(pid, d)


def recalcular_qualidade(pedido):
    pid, voo = str(pedido.get("projeto") or ""), str(pedido.get("voo") or "")
    if not _valido(pid, voo) or not ler_voo(pid, voo):
        return 404, {"erro": idioma.t("Voo não encontrado.")}
    imp = ler_json(pasta_voo(pid, voo) / "importado.json", {})
    mds = imp.get("mds", {}).get("caminho")
    nuv = imp.get("nuvem", {}).get("nome")
    nuv = projeto_dados.resolver_dado(f"{nuv}.copc.laz") if nuv else None
    if not (mds and Path(mds).is_file()) and not (nuv and Path(nuv).is_file()):
        return 400, {"erro": idioma.t("Traga primeiro o MDS ou a nuvem para o projeto (em Resultados).")}
    q = avaliar_qualidade(pid, voo, mds, nuv)
    return (200, q) if q else (400, {"erro": idioma.t("Não há pontos de apoio nem de verificação.")})


# o que fica ao limpar a pasta de trabalho (o resto são intermédios que o motor volta a fazer se for preciso)
FICAR_ODM = ["odm_orthophoto", "odm_dem", "odm_report", "odm_georeferencing", "opensfm/stats", "cameras.json",
             "gcp_list.txt", "consultop_odm.log", "consultop_importar.log", "consultop_ortomosaico.log"]


def limpar_trabalho(pedido):
    pid, voo = str(pedido.get("projeto") or ""), str(pedido.get("voo") or "")
    if not _valido(pid, voo) or not ler_voo(pid, voo):
        return 404, {"erro": idioma.t("Voo não encontrado.")}
    if TRABALHO.get("estado") == "a_processar" and TRABALHO.get("voo") == voo:
        return 409, {"erro": idioma.t("Este voo está a ser processado.")}
    t = pasta_trabalho(pid, voo)
    if not t.is_dir():
        return 200, {"ok": True, "libertado_gb": 0}
    import arrumar

    antes = arrumar.tamanho(t)
    ficar = {t / f for f in FICAR_ODM}
    for f in list(t.iterdir()):
        if f.name == "metashape" or f in ficar:
            continue
        if f.is_dir():
            if any(str(x).startswith(str(f) + os.sep) for x in ficar):   # ex.: opensfm (fica só opensfm\stats)
                for g in list(f.iterdir()):
                    if g not in ficar:
                        shutil.rmtree(g, ignore_errors=True) if g.is_dir() else g.unlink(missing_ok=True)
            else:
                shutil.rmtree(f, ignore_errors=True)
        else:
            f.unlink(missing_ok=True)
    depois = arrumar.tamanho(t)
    return 200, {"ok": True, "libertado_gb": round((antes - depois) / 1e9, 2), "fica_gb": round(depois / 1e9, 2)}


def abrir(pedido):
    pid, voo = str(pedido.get("projeto") or ""), str(pedido.get("voo") or "")
    if not _valido(pid, voo):
        return 404, {"erro": idioma.t("Voo não encontrado.")}
    alvo = {"trabalho": pasta_trabalho(pid, voo), "saidas": pasta_saidas_foto(pid),
            "ortomosaico": Path((ler_json(pasta_voo(pid, voo) / "ortomosaico.json", {}) or {}).get("pasta") or "-"),
            "relatorio": Path((resultados(pid, voo).get("relatorio") or {}).get("caminho") or "-"),
            "fotos": Path((ler_voo(pid, voo) or {}).get("pasta_fotos") or "")}.get(pedido.get("o"))
    if not alvo or not alvo.exists():
        return 404, {"erro": idioma.t("Ainda não existe.")}
    if os.name == "nt":
        os.startfile(alvo)
    return 200, {"ok": True, "caminho": str(alvo)}


# ---------------------------------------------------------------- pedidos HTTP
def estado_geral(q):
    pid = str(q.get("projeto") or "")
    if not _valido(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    p = ler_json(projeto_dados.arq(pid, "projeto"), {})
    return 200, {"projeto": {"id": pid, "nome": p.get("nome", pid), "epsg": epsg_projeto(pid)},
                 "odm": caminho_odm(), "voos": listar_voos(pid), "trabalho": estado_trabalho(),
                 "qualidades": {k: v["rotulo"] for k, v in QUALIDADES.items()},
                 "perfis": {k: {"feature-quality": v["feature"], "pc-quality": v["pc"], **v["extra"]} for k, v in QUALIDADES.items()},
                 "odm_opcoes": ODM_OPCOES, "metashape": caminho_metashape(), "ms_opcoes": MS_OPCOES}


def pontos_projeto(q):
    pid = str(q.get("projeto") or "")
    if not _valido(pid):
        return 404, {"erro": idioma.t("Projeto não encontrado.")}
    return 200, {"pontos": [{k: p.get(k) for k in ("num", "x", "y", "z", "desc", "origem", "fonte")}
                            for p in projeto_dados.ler_pontos(pid)["pontos"]]}


def tratar_get(caminho, q):
    """Devolve (código, corpo, tipo): corpo é um dict (JSON) ou bytes."""
    if caminho == "/api/foto/miniatura":
        c, d = miniatura(q)
        return c, d, "image/jpeg"
    if caminho == "/api/foto/recorte":
        c, d = recorte(q)
        return c, d, "image/jpeg"
    rotas = {
        "/api/foto/estado": lambda: estado_geral(q),
        "/api/foto/voo": lambda: dados_voo(str(q.get("projeto") or ""), str(q.get("voo") or "")),
        "/api/foto/candidatas": lambda: candidatas(q),
        "/api/foto/pontos": lambda: pontos_projeto(q),
        "/api/foto/trabalho": lambda: (200, estado_trabalho()),
    }
    if caminho in rotas:
        c, d = rotas[caminho]()
        return c, d, "json"
    return 404, {"erro": idioma.t("Pedido desconhecido.")}, "json"


def tratar_post(caminho, pedido):
    rotas = {
        "/api/foto/odm": lambda: definir_odm(pedido),
        "/api/foto/voo/novo": lambda: novo_voo(pedido),
        "/api/foto/voo/opcoes": lambda: gravar_opcoes(pedido),
        "/api/foto/voo/apagar": lambda: apagar_voo(pedido),
        "/api/foto/apoio": lambda: gravar_apoio(pedido),
        "/api/foto/marca": lambda: gravar_marca(pedido),
        "/api/foto/afinar": lambda: afinar_marca(pedido),
        "/api/foto/processar": lambda: iniciar_processar(pedido),
        "/api/foto/metashape": lambda: definir_metashape(pedido),
        "/api/foto/importar": lambda: iniciar_importar(pedido),
        "/api/foto/qualidade": lambda: recalcular_qualidade(pedido),
        "/api/foto/ortomosaico": lambda: iniciar_ortomosaico(pedido),
        "/api/foto/cancelar": cancelar,
        "/api/foto/limpar": limpar,
        "/api/foto/abrir": lambda: abrir(pedido),
        "/api/foto/limpar-trabalho": lambda: limpar_trabalho(pedido),
    }
    if caminho in rotas:
        return rotas[caminho]()
    return 404, {"erro": idioma.t("Pedido desconhecido.")}
