r"""idioma_extrair.py — Lista as frases da interface e diz, por idioma, o que falta traduzir e o que já não se usa.

    python idioma_extrair.py                   todos os separadores já passados para t()
    python idioma_extrair.py inicio            só um separador
    python idioma_extrair.py --escrever inicio acrescenta as frases em falta a idiomas/<idioma>.json com "" (para
                                               preencher), ordenadas; nunca apaga nada

As frases são as chaves dos dicionários (normalizadas como no idioma.py/idioma.js):
  - .js e .py: os literais em t("..."), IDIOMA.t("...") e idioma.t("...") (aspas, plicas ou crases sem ${...});
    nt("...") só marca a frase (nomes de listas oficiais gravados na origem e traduzidos ao mostrar);
  - .html: o texto e os atributos title/placeholder/aria-label (e o value dos botões input), com as regras do
    idioma.js (salta script/style/textarea/code/pre e [translate=no]), mais os t("...") dos <script> da página.
Só conta o que tem letras (um "✕" ou "12,5" não se traduz).
"""
import ast
import json
import re
import sys
from html.parser import HTMLParser
from pathlib import Path

AQUI = Path(__file__).resolve().parent
sys.path.insert(0, str(AQUI))
import idioma  # noqa: E402

# separador → ficheiros (de app/) cujas frases lhe pertencem; cresce a cada passo. Um ficheiro que ainda não exista
# salta-se.
FICHEIROS = {
    "inicio": ["inicio.html", "barra.js", "sobre.js", "subabas.js", "idioma.js", "idioma.py", "servidor.py", "fila.py",
               "manual.html", "manual.js", "modulos.js"],
    # o sigef_ia.js fica de fora: os textos dele são para as IAs (MCP), não para o utilizador
    "sigef": ["sigef.html", "sigef.js", "sigef_geo.js", "sigef_incra.js", "sigef_sigmas.js", "sigef_cartorios.js",
              "sigef_municipios.js", "sigef_receber.js", "sigef_documentos.js", "sigef_servidao.js", "sigef_divisao.js",
              "sigef_matricula.js", "sigef_notas.js", "servidao_geo.js", "matricula_geo.js", "notas_geo.js",
              "sigef.py", "sigef_cartorios.py", "sigef_documentos.py", "sigef_gabinete.py", "sigef_incra.py",
              "sigef_municipios.py", "sigef_notas.py", "sigef_planta.py", "sigef_saidas.py", "sigef_servidao.py",
              "sigef_sigri.py"],
    "gabinete": ["rotunda_dxf.py", "topo.html", "estrada_geo.js", "topo_analise.js", "seccao_geo.js", "topo_estradas.js",
                 "diretriz_edicao.js", "troco_livre_geo.js", "troco_livre.js", "topo_norma.js", "topo_seccao.js",
                 "rotunda_geo.js", "topo_rotundas.js", "ligacao_geo.js", "topo_ligacoes.js", "drenagem_geo.js",
                 "topo_drenagem.js", "topo_ajustes.js", "topo_selecao.js", "topo_implantacao.js", "topo_obra.js",
                 "topo_superficies.js", "topo_zona_nuvem.js", "exportar_keypoints.js", "topo_doca.js",
                 "grupos_gestor.js", "topo_grupos.js", "topo_fita.js", "topo_comandos.js", "topo_navegacao.js",
                 "topo_separadores.js", "topo_sem_terreno.js", "topo_satelite.js", "topo_orto_cad.js", "topo_orto_nuvem.js", "topo_sigef.js", "topo_layout.js",
                 "transladar.js", "escolha.js", "pontos_gestor.js", "topo_pontos.js", "topo_menu.js", "topo_pontos_selecao.js",
                 "cad_geo.js", "topo_cad.js", "topo_cad_edicao.js", "topo_parcelas.js", "parcela_divisao_geo.js",
                 "topo_parcelas_ia.js", "topo_divisao.js", "topo_cotas.js", "topo_vista.js", "topo_referencias.js",
                 "topo_quad.js", "topo_perfis.js", "topo_relatorio.js", "topo_historico.js", "topo_objetos.js",
                 "topo_propriedades.js", "topo_seta.js", "topo_comecar.js", "topo_copias.js", "saidas.js", "topo_api.py", "referencias.py",
                 "estrada_dxf.py", "perfis_dxf.py", "dxf_importar.py", "landxml_cmp.py", "kml.py", "orto_cad.py", "orto_nuvem.py"],
    # os *_preparar.py são scripts de consola; os relatórios e as monografias ficam para o passo 6 (ficheiros produzidos)
    "gnss": ["gnss_relatorio.py", "gnss.html", "gnss.js", "gnss_mapa.js", "gnss_geo.js", "gnss.py", "gnss_ajuste.py", "gnss_base.py", "gnss_rede.py",
             "gnss_coord.py", "gnss_descargas.py", "gnss_estacoes.py", "gnss_ppp.py", "gnss_referenciais.py",
             "gnss_rinex.py", "gnss_rtklib.py", "gnss_vemos.py", "gnss_opcoes.py", "gnss_verificar.py", "gnss_rover.py", "gnss_rtk.py", "gnss_saidas.py", "gnss_satelites.py", "gnss_partes.py", "gnss_vizinhas.py"],
    "redes": ["redes_relatorio.py", "redes_monografias.py", "redes.html", "redes.js", "redes.py", "redes_ajuste.py", "redes_ler.py"],
    "voos": ["voos.html", "voos.js", "voos_plano.js", "voos_geo.js", "voos.py", "voos_energia.py", "voos_limites.py",
             "voos_zonas.py", "voos_relatorio.py"],
    # passo 5; o perfil (⚙ das configurações) e a lista dos sistemas de coordenadas servem várias páginas e ficam no
    # projeto. O codigos.js é configuração do utilizador (os nomes são dados) e o motor_metashape.py corre dentro do
    # Metashape, sem o idioma.py
    "projeto": ["projeto.html", "perfil.js", "sistemas_coord.js", "perfil.py", "projeto_dados.py", "arrumar.py",
                "copias.py", "modulos.py", "nuvem_formatos.py", "transladar.py"],
    "visualizador": ["visualizador.html", "picker.js", "projeto.js", "camadas.js", "correcao.js", "corte.js", "pilhas.js", "pilhas.py",
                     "afinamento.js", "horizontal.js", "caixa.js", "zona_keypoints.js", "visualizador_paineis.js",
                     "visualizador_grupos.js", "afinar.py", "afinar_zona.py", "horizontal.py", "planta_nuvem.py"],
    "registo": ["trajetoria_relatorio.py", "registo.html", "registo.js", "registo_geo.js", "registo_seccao.js", "trajetoria.js",
                "trajetoria_mapa.js", "registo.py", "registo_bloco.py", "registo_grosseiro.py", "registo_icp.py",
                "registo_seccao.py", "registo_trocos.py", "trajetoria.py", "trajetoria_calc.py", "trajetoria_espaco.py"],
    "fotogrametria": ["fotogrametria.html", "fotogrametria.js", "voo_plano.js", "fotogrametria.py", "voo_plano.py"],
    "biblioteca": ["regras.html"],
    "layout": ["layout.html", "layout.js", "layout.py"],
}
# ficheiros com origem em pt-BR (o separador SIGEF): o pt-BR.json não precisa das frases deles
ORIGEM_PT_BR = ("sigef", "servidao_geo", "matricula_geo", "notas_geo")
TRADUZIDOS = [c for c in idioma.IDIOMAS if c != idioma.ORIGEM]

_CHAMADA = re.compile(r"""(?:(?<![\w$.])n?|(?<=IDIOMA\.)|(?<=idioma\.))t\(\s*(["'`])((?:\\.|(?!\1)[^\\])*)\1""", re.S)
_LETRA = re.compile(r"[^\W\d_]")


def _letras(s):
    return bool(_LETRA.search(s))


def _do_codigo(texto):
    out = set()
    for m in _CHAMADA.finditer(texto):
        q, s = m.group(1), m.group(2)
        if q == "`" and "${" in s:
            continue
        s = s.replace("\\n", "\n").replace("\\" + q, q).replace("\\\\", "\\")
        s = idioma.normalizar(s)
        if s and _letras(s):
            out.add(s)
    return out


class _LeitorHtml(HTMLParser):
    SALTAR = {"script", "style", "textarea", "code", "pre"}
    VAZIOS = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"}
    ATRIBUTOS = ("title", "placeholder", "aria-label")

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.frases, self.pilha, self.scripts = set(), [], []

    def _fora(self):
        return any(salta for _, salta in self.pilha)

    def _juntar(self, s):
        s = idioma.normalizar(s or "")
        if s and _letras(s):
            self.frases.add(s)

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        salta = self._fora() or tag in self.SALTAR or a.get("translate") == "no"
        if not salta:
            for nome in self.ATRIBUTOS:
                self._juntar(a.get(nome))
            if tag == "input" and (a.get("type") or "").lower() in ("button", "submit"):
                self._juntar(a.get("value"))
        if tag not in self.VAZIOS:
            self.pilha.append((tag, salta))

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if tag not in self.VAZIOS and self.pilha and self.pilha[-1][0] == tag:
            self.pilha.pop()

    def handle_endtag(self, tag):
        for i in range(len(self.pilha) - 1, -1, -1):
            if self.pilha[i][0] == tag:
                del self.pilha[i:]
                return

    def handle_data(self, dados):
        if self.pilha and self.pilha[-1][0] == "script":
            self.scripts.append(dados)
        elif not self._fora():
            self._juntar(dados)


def _do_python(texto):
    """As frases de um .py, lidas pelo ast: assim uma frase partida em várias linhas ("a " "b") fica inteira."""
    try:
        arvore = ast.parse(texto)
    except SyntaxError:
        return _do_codigo(texto)
    out = set()
    for no in ast.walk(arvore):
        if not (isinstance(no, ast.Call) and no.args and isinstance(no.args[0], ast.Constant)
                and isinstance(no.args[0].value, str)):
            continue
        f = no.func
        if (isinstance(f, ast.Name) and f.id in ("t", "nt")) or \
                (isinstance(f, ast.Attribute) and f.attr == "t" and isinstance(f.value, ast.Name)
                 and f.value.id in ("idioma", "IDIOMA")):
            s = idioma.normalizar(no.args[0].value)
            if s and _letras(s):
                out.add(s)
    return out


def frases(caminho):
    """As frases de um ficheiro (.js, .py ou .html), normalizadas."""
    caminho = Path(caminho)
    texto = caminho.read_text("utf-8", errors="replace")
    if caminho.suffix.lower() == ".py":
        return _do_python(texto)
    if caminho.suffix.lower() == ".html":
        leitor = _LeitorHtml()
        leitor.feed(texto)
        leitor.close()
        return leitor.frases | _do_codigo("\n".join(leitor.scripts))
    return _do_codigo(texto)


def _origem_pt_br(nome):
    return nome.startswith(ORIGEM_PT_BR)


def _precisas(separadores):
    """{idioma: set(frases)} que cada idioma tem de ter traduzidas, para estes separadores."""
    precisa = {c: set() for c in TRADUZIDOS}
    for sep in separadores:
        for nome in FICHEIROS.get(sep, []):
            arq = AQUI / nome
            if not arq.is_file():
                continue
            fs = frases(arq)
            for c in TRADUZIDOS:
                if c == "pt-BR" and _origem_pt_br(nome):
                    continue
                precisa[c] |= fs
    return precisa


def _todas_usadas():
    usadas = set()
    for arq in AQUI.iterdir():
        if arq.suffix.lower() in (".js", ".py", ".html") and arq.is_file():
            usadas |= frases(arq)
    return usadas


def _ler(cod):
    arq = idioma.PASTA_IDIOMAS / f"{cod}.json"
    try:
        return json.loads(arq.read_text("utf-8"))
    except (OSError, ValueError):
        return {}


def relatorio(separadores=None):
    """{idioma: {"falta": [frases sem tradução], "orfas": [traduções que nenhum ficheiro usa]}}."""
    separadores = list(FICHEIROS) if separadores is None else separadores
    precisa, usadas = _precisas(separadores), _todas_usadas()
    out = {}
    for c in TRADUZIDOS:
        d = {idioma.normalizar(k): v for k, v in _ler(c).items()}
        out[c] = {"falta": sorted(f for f in precisa[c] if not (d.get(f) or "").strip()),
                  "orfas": sorted(k for k in d if k not in usadas)}
    return out


def escrever(separadores=None):
    """Acrescenta as frases em falta (com "") aos dicionários, ordenados; devolve {idioma: quantas}."""
    separadores = list(FICHEIROS) if separadores is None else separadores
    precisa, novas = _precisas(separadores), {}
    for c in TRADUZIDOS:
        d = _ler(c)
        chaves = {idioma.normalizar(k) for k in d}
        acrescentar = [f for f in precisa[c] if f not in chaves]
        for f in acrescentar:
            d[f] = ""
        novas[c] = len(acrescentar)
        idioma.PASTA_IDIOMAS.mkdir(exist_ok=True)
        (idioma.PASTA_IDIOMAS / f"{c}.json").write_text(
            json.dumps(dict(sorted(d.items(), key=lambda kv: kv[0].casefold())), ensure_ascii=False, indent=1) + "\n", "utf-8")
    return novas


def main(args):
    esc = "--escrever" in args
    seps = [a for a in args if not a.startswith("--")] or None
    if esc:
        for c, n in escrever(seps).items():
            print(f"{c}: {n} frases novas acrescentadas")
    for c, r in relatorio(seps).items():
        print(f"\n== {c}: {len(r['falta'])} por traduzir, {len(r['orfas'])} já não usadas")
        for f in r["falta"][:40]:
            print("   falta:", f)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
