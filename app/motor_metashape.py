"""
motor_metashape.py — Motor Metashape do separador Fotogrametria. Corre DENTRO do Metashape
Professional (usa a licença ativada nesse computador), lançado pelo Consultop:

    metashape.exe -r motor_metashape.py <pasta>\\trabalho.json     (janela minimizada; fecha-se no fim)

O trabalho.json (escrito pelo fotogrametria.py) tem as fotos, a posição de cada foto, os pontos de
apoio e de verificação com as marcas feitas no Consultop e as opções. O script:
  1. cria o projeto (projeto.psx) no sistema de coordenadas do projeto;
  2. alinha as fotos;
  3. põe os marcadores (apoio: entram no ajuste; verificação: só medem) e otimiza a câmara;
  4. calcula o erro de cada marcador (como o save_estimated_reference.py oficial da Agisoft);
  5. nuvem densa, MDS e ortomosaico; exporta tudo e o relatório PDF.

Não escreve na consola (no Windows uma aplicação gráfica pode não ter consola): o progresso vai
para progresso.json e as mensagens para metashape.log, na mesma pasta; o Consultop vai lendo.
Escrito para o Metashape 2.x (testado no desenho com a API 2.3/2.4). As chamadas passam por
chamar(), que tira um parâmetro que a versão instalada não conheça em vez de falhar.
"""
import json
import math
import os
import sys
import time
import traceback

import Metashape

PASTA = None
LOG = None
ESTADO = {"estado": "a_processar", "progresso": 0, "etapa": "A começar", "inicio": time.time()}

# etapas e peso de cada uma no tempo total (para a barra)
ETAPAS = [("fotos", "A ler as fotos", 2), ("pares", "Pontos homólogos", 14), ("alinhar", "Alinhamento", 8),
          ("otimizar", "Pontos de apoio e otimização da câmara", 3), ("profundidade", "Mapas de profundidade", 30),
          ("nuvem", "Nuvem densa", 14), ("mds", "MDS", 8), ("orto", "Ortomosaico", 14), ("exportar", "A exportar", 7)]


def gravar_estado():
    tmp = os.path.join(PASTA, "progresso.json.tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(ESTADO, f, ensure_ascii=False)
    os.replace(tmp, os.path.join(PASTA, "progresso.json"))


def registo(msg):
    linha = time.strftime("%H:%M:%S ") + str(msg)
    try:
        LOG.write(linha + "\n")
        LOG.flush()
    except Exception:
        pass
    try:
        print(linha)
    except Exception:
        pass


def etapa(chave):
    """Marca o início de uma etapa e devolve a função de progresso (0-100) dessa etapa."""
    total = sum(p for _, _, p in ETAPAS)
    feito = 0
    for k, rotulo, peso in ETAPAS:
        if k == chave:
            break
        feito += peso
    peso = dict((k, p) for k, _, p in ETAPAS)[chave]
    rotulo = dict((k, r) for k, r, _ in ETAPAS)[chave]
    ESTADO.update(etapa=rotulo, progresso=round(100.0 * feito / total, 1))
    gravar_estado()
    registo("== " + rotulo)
    ultimo = [0.0]

    def progresso(p):
        agora = time.time()
        if agora - ultimo[0] < 2 and p < 100:
            return
        ultimo[0] = agora
        ESTADO["progresso"] = round(100.0 * (feito + peso * max(0.0, min(float(p), 100.0)) / 100.0) / total, 1)
        gravar_estado()
    return progresso


def chamar(funcao, nome, **kw):
    """Chama uma função da API; se a versão instalada não conhecer um parâmetro, tira-o e tenta outra vez."""
    while True:
        try:
            return funcao(**kw)
        except TypeError as e:
            msg = str(e)
            fora = [k for k in kw if k in msg]
            if not fora:
                raise
            for k in fora:
                registo("  (aviso) %s: esta versão não aceita o parâmetro %s; sigo sem ele" % (nome, k))
                kw.pop(k)


def enum(*nomes):
    """Primeiro atributo que exista (os nomes mudam entre versões do Metashape)."""
    for nome in nomes:
        obj = Metashape
        try:
            for parte in nome.split("."):
                obj = getattr(obj, parte)
            return obj
        except AttributeError:
            continue
    return None


def vetor(*v):
    return Metashape.Vector(list(v))


def erro_marcador(chunk, marker):
    """Erro (E, N, Z em metros, no referencial local) entre a posição estimada e a de campo.
    Mesma conta do save_estimated_reference.py da Agisoft."""
    if not marker.position or not marker.reference.location:
        return None
    transform = chunk.transform.matrix
    crs = chunk.crs
    if getattr(chunk, "marker_crs", None):
        transform = Metashape.CoordinateSystem.datumTransform(crs, chunk.marker_crs) * transform
        crs = chunk.marker_crs
    ecef = crs.geoccs or Metashape.CoordinateSystem("LOCAL")
    loc_ecef = transform.mulp(marker.position)
    estimada = Metashape.CoordinateSystem.transform(loc_ecef, ecef, crs)
    erro = (Metashape.CoordinateSystem.transform(estimada, crs, ecef) -
            Metashape.CoordinateSystem.transform(marker.reference.location, crs, ecef))
    erro = crs.localframe(loc_ecef).rotation() * erro
    return estimada, erro


def erro_projecoes(chunk, marker):
    """Erro médio (px) entre onde a marca foi posta em cada foto e onde o ajuste diz que está."""
    if not marker.position:
        return None, 0
    soma, n = 0.0, 0
    for camera, proj in marker.projections.items():
        if not camera.transform or not proj or not getattr(proj, "pinned", True):
            continue
        p = camera.project(marker.position)
        if p is None:
            continue
        c = proj.coord
        soma += (p.x - c.x) ** 2 + (p.y - c.y) ** 2
        n += 1
    return (math.sqrt(soma / n) if n else None), n


def main():
    global PASTA, LOG
    arq = next((a for a in reversed(sys.argv) if a.lower().endswith(".json")), None) or os.environ.get("CONSULTOP_TRABALHO")
    with open(arq, encoding="utf-8") as f:
        job = json.load(f)
    PASTA = job["saida"]
    os.makedirs(PASTA, exist_ok=True)
    LOG = open(os.path.join(PASTA, "metashape.log"), "a", encoding="utf-8")
    op = job.get("opcoes") or {}
    registo("Metashape %s · %d fotos · %d marcadores · EPSG:%s" % (Metashape.app.version, len(job["fotos"]),
                                                                 len(job["marcadores"]), job["epsg"]))
    licenca = getattr(Metashape, "license", None)
    if licenca is not None and getattr(licenca, "valid", True) is False:
        raise RuntimeError("O Metashape não está ativado neste computador (a licença Professional é precisa).")

    doc = Metashape.Document()
    doc.save(os.path.join(PASTA, "projeto.psx"))
    chunk = doc.addChunk()
    crs = Metashape.CoordinateSystem("EPSG::%d" % int(job["epsg"]))
    chunk.crs = crs
    for nome in ("camera_crs", "marker_crs"):
        try:
            setattr(chunk, nome, crs)
        except Exception:
            pass

    # 1. fotos e a posição de cada uma (já no sistema do projeto, calculada pelo Consultop)
    prog = etapa("fotos")
    chamar(chunk.addPhotos, "addPhotos", filenames=job["fotos"], progress=prog)
    camaras = {os.path.basename(c.photo.path).lower(): c for c in chunk.cameras if c.photo}

    def precisao(chave, padrao):           # 0, negativo ou inválido daria pesos infinitos
        try:
            x = float(op.get(chave, padrao))
            return x if math.isfinite(x) and x > 0 else padrao
        except (TypeError, ValueError):
            return padrao
    gps_xy, gps_z = precisao("gps_xy", 5.0), precisao("gps_z", 10.0)
    com_ref = []
    for nome, ref in job["camaras"].items():
        c = camaras.get(nome.lower())
        if not c:
            continue
        valores = [ref.get("e"), ref.get("n"), ref.get("alt")]
        if all(isinstance(x, (int, float)) and math.isfinite(x) for x in valores):
            c.reference.location = vetor(*valores)
            com_ref.append(valores)
            rtk = ref.get("rtk") == 50
            c.reference.location_accuracy = vetor(0.05, 0.05, 0.10) if rtk else vetor(gps_xy, gps_xy, gps_z)
            c.reference.enabled = True
        try:
            c.reference.rotation_enabled = False
        except Exception:
            pass
    if com_ref:
        es, ns, zs = zip(*com_ref)
        registo("Posição das fotos (EPSG:%s): %d de %d · E %.1f a %.1f · N %.1f a %.1f · altitude %.1f a %.1f · precisão %g/%g m" % (
            job["epsg"], len(com_ref), len(chunk.cameras), min(es), max(es), min(ns), max(ns), min(zs), max(zs), gps_xy, gps_z))
    else:
        registo("  (aviso) nenhuma foto com posição válida: a georreferência vem só dos pontos de apoio")
    if op.get("obturador"):
        modelo = enum("Shutter.Model.Regularized", "Shutter.Regularized")
        for s in chunk.sensors:
            try:
                s.rolling_shutter = modelo if modelo is not None else True
            except Exception as e:
                registo("  (aviso) não consegui ligar a compensação do obturador eletrónico: %s" % e)
    doc.save()

    # 2. alinhamento
    prog = etapa("pares")
    chamar(chunk.matchPhotos, "matchPhotos", downscale=int(op.get("alinhamento", 1)),
           keypoint_limit=int(op.get("keypoints", 40000)), tiepoint_limit=int(op.get("tiepoints", 10000)),
           generic_preselection=True, reference_preselection=True, progress=prog)
    prog = etapa("alinhar")
    try:
        chamar(chunk.alignCameras, "alignCameras", progress=prog)
    except RuntimeError as e:
        if "nfinite" not in str(e):
            raise
        # A posição das fotos estragou a transformação do bloco: alinhar só com as fotos e
        # georreferenciar depois pelos pontos de apoio (o que interessa sem RTK).
        registo("  (aviso) %s — volto a alinhar sem a posição das fotos; a georreferência fica pelos pontos de apoio" % e)
        for c in chunk.cameras:
            try:
                c.reference.enabled = False
            except Exception:
                pass
        chamar(chunk.alignCameras, "alignCameras", reset_alignment=True, progress=prog)
        if sum(1 for m in job["marcadores"] if m["papel"] == "apoio") < 3:
            raise RuntimeError("Sem a posição das fotos são precisos pelo menos 3 pontos de apoio marcados.")
    alinhadas = sum(1 for c in chunk.cameras if c.transform)
    registo("Fotos alinhadas: %d de %d" % (alinhadas, len(chunk.cameras)))
    fora = [c for c in chunk.cameras if not c.transform]
    if fora and alinhadas >= 3:
        # segunda volta só com as que ficaram de fora (o mesmo que "Align Selected Cameras" no Metashape)
        registo("A tentar alinhar outra vez as %d fotos que ficaram de fora..." % len(fora))
        try:
            chamar(chunk.alignCameras, "alignCameras", cameras=fora, reset_alignment=False, progress=prog)
            antes, alinhadas = alinhadas, sum(1 for c in chunk.cameras if c.transform)
            registo("  mais %d alinhadas: %d de %d" % (alinhadas - antes, alinhadas, len(chunk.cameras)))
        except Exception as e:
            registo("  (aviso) a segunda volta não correu: %s" % e)
    if alinhadas < 3:
        raise RuntimeError("O Metashape não conseguiu alinhar as fotos.")
    doc.save()

    # 3. marcadores com as marcas feitas no Consultop; otimização da câmara
    prog = etapa("otimizar")
    gcp_xy, gcp_z = float(op.get("gcp_xy", 0.02)), float(op.get("gcp_z", 0.03))
    try:
        chunk.marker_projection_accuracy = float(op.get("marca_px", 0.5))
    except Exception:
        pass
    marcadores = {}
    for m in job["marcadores"]:
        mk = chunk.addMarker()
        mk.label = str(m["num"])
        mk.reference.location = vetor(m["x"], m["y"], m["z"])
        mk.reference.accuracy = vetor(gcp_xy, gcp_xy, gcp_z)
        mk.reference.enabled = m["papel"] == "apoio"   # verificação: fica fora do ajuste
        for p in m["marcas"]:
            c = camaras.get(p["foto"].lower())
            if c:
                mk.projections[c] = Metashape.Marker.Projection(vetor(p["u"], p["v"]), True)
        marcadores[mk.label] = (mk, m["papel"])
    try:
        chunk.updateTransform()
    except Exception:
        pass
    if op.get("limpar"):
        filtro = enum("TiePoints.Filter", "PointCloud.Filter")
        criterio = enum("TiePoints.Filter.ReprojectionError", "PointCloud.Filter.ReprojectionError")
        nuvem = getattr(chunk, "tie_points", None) or getattr(chunk, "point_cloud", None)
        if filtro and criterio is not None and nuvem is not None:
            try:
                f = filtro()
                f.init(chunk, criterion=criterio)
                f.removePoints(float(op.get("limpar_px", 0.5)))
                registo("Pontos homólogos com erro de reprojeção acima de %s px removidos" % op.get("limpar_px", 0.5))
            except Exception as e:
                registo("  (aviso) limpeza dos pontos homólogos não feita: %s" % e)
    fit = {"fit_f": True, "fit_cx": True, "fit_cy": True, "fit_k1": True, "fit_k2": True, "fit_k3": True,
           "fit_p1": True, "fit_p2": True, "fit_b1": bool(op.get("fit_b")), "fit_b2": bool(op.get("fit_b")),
           "fit_k4": bool(op.get("fit_k4")), "adaptive_fitting": bool(op.get("adaptativo"))}
    chamar(chunk.optimizeCameras, "optimizeCameras", progress=prog, **fit)
    doc.save()

    erros = {"versao_metashape": Metashape.app.version, "fotos_total": len(chunk.cameras), "fotos_alinhadas": alinhadas,
             "nao_alinhadas": sorted(os.path.basename(c.photo.path) for c in chunk.cameras if not c.transform and c.photo),
             "pontos": []}
    try:
        erros["pontos_esparsos"] = len((getattr(chunk, "tie_points", None) or chunk.point_cloud).points)
    except Exception:
        pass
    for rotulo, (mk, papel) in marcadores.items():
        r = erro_marcador(chunk, mk)
        px, n = erro_projecoes(chunk, mk)
        linha = {"num": rotulo, "papel": papel, "fotos": n, "px": round(px, 2) if px is not None else None}
        if n == 0:
            # nenhuma das fotos onde foi marcado ficou alinhada: o "erro" seria só a coordenada de campo
            linha["sem_fotos"] = True
            r = None
        if r:
            est, e = r
            linha.update(e=round(e.x, 4), n=round(e.y, 4), z=round(e.z, 4),
                         x_est=round(est.x, 3), y_est=round(est.y, 3), z_est=round(est.z, 3))
        erros["pontos"].append(linha)
    for papel in ("apoio", "verificacao"):
        l = [p for p in erros["pontos"] if p["papel"] == papel and "e" in p]
        if l:
            rms = lambda k: math.sqrt(sum(p[k] ** 2 for p in l) / len(l))
            erros[papel] = {"pontos": len(l), "e": round(rms("e"), 4), "n": round(rms("n"), 4), "z": round(rms("z"), 4),
                            "xy": round(math.sqrt(rms("e") ** 2 + rms("n") ** 2), 4),
                            "total": round(math.sqrt(rms("e") ** 2 + rms("n") ** 2 + rms("z") ** 2), 4)}
            registo("Erro nos pontos de %s (%d): XY %.3f m · Z %.3f m · 3D %.3f m" % (
                papel, len(l), erros[papel]["xy"], erros[papel]["z"], erros[papel]["total"]))
    with open(os.path.join(PASTA, "erros.json"), "w", encoding="utf-8") as f:
        json.dump(erros, f, ensure_ascii=False, indent=1)
    if op.get("so_ajuste"):
        registo("Só o ajuste foi pedido: paro aqui (veja os erros dos marcadores).")
        ESTADO.update(estado="concluido", progresso=100, etapa="Ajuste concluído")
        gravar_estado()
        return

    # 4. nuvem densa, MDS e ortomosaico
    filtros = {"suave": "MildFiltering", "moderado": "ModerateFiltering", "agressivo": "AggressiveFiltering",
               "nenhum": "NoFiltering"}
    filtro = enum(filtros.get(op.get("filtro"), "MildFiltering"), "FilterMode." + filtros.get(op.get("filtro"), "MildFiltering"))
    prog = etapa("profundidade")
    chamar(chunk.buildDepthMaps, "buildDepthMaps", downscale=int(op.get("profundidade", 2)), filter_mode=filtro,
           progress=prog)
    doc.save()
    prog = etapa("nuvem")
    chamar(chunk.buildPointCloud, "buildPointCloud", progress=prog)
    doc.save()
    prog = etapa("mds")
    kw = {"source_data": Metashape.PointCloudData, "progress": prog}
    if op.get("mds_cm"):
        kw["resolution"] = float(op["mds_cm"]) / 100.0
    chamar(chunk.buildDem, "buildDem", **kw)
    doc.save()
    prog = etapa("orto")
    kw = {"surface_data": Metashape.ElevationData, "progress": prog}
    if op.get("orto_cm"):
        kw["resolution"] = float(op["orto_cm"]) / 100.0
    chamar(chunk.buildOrthomosaic, "buildOrthomosaic", **kw)
    doc.save()

    # 5. exportar (no sistema do projeto, que é o do chunk)
    prog = etapa("exportar")
    chamar(chunk.exportPointCloud, "exportPointCloud", path=os.path.join(PASTA, "nuvem.laz"),
           source_data=Metashape.PointCloudData, crs=crs, progress=prog)
    chamar(chunk.exportRaster, "exportRaster", path=os.path.join(PASTA, "mds.tif"),
           source_data=Metashape.ElevationData, progress=prog)
    chamar(chunk.exportRaster, "exportRaster", path=os.path.join(PASTA, "ortomosaico.tif"),
           source_data=Metashape.OrthomosaicData, save_alpha=True, progress=prog)
    try:
        chamar(chunk.exportReport, "exportReport", path=os.path.join(PASTA, "relatorio.pdf"),
               title="Consultop · " + str(job.get("nome", "")), progress=prog)
    except Exception as e:
        registo("  (aviso) relatório PDF não exportado: %s" % e)
    doc.save()
    ESTADO.update(estado="concluido", progresso=100, etapa="Concluído")
    gravar_estado()
    registo("Concluído.")


def correr():
    try:
        main()
    except Exception as e:
        ESTADO.update(estado="erro", erro=str(e))
        try:
            registo("ERRO: %s" % e)
            registo(traceback.format_exc())
            gravar_estado()
        except Exception:
            pass
    finally:
        try:
            if LOG:
                LOG.close()
        except Exception:
            pass
        if not os.environ.get("CONSULTOP_NAO_SAIR"):
            try:
                Metashape.app.quit()     # fechar o Metashape lançado pelo Consultop
            except Exception:
                pass


correr()      # dentro do Metashape (-r) o script não corre como __main__: arranca sempre
