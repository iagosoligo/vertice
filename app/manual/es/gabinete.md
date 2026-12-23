# Gabinete

El Gabinete es la página de trabajo de un proyecto: puntos, superficies, dibujo CAD, cotas, parcelas, volúmenes,
perfiles y la obra (carreteras, glorietas, enlaces, drenaje y ajustes). Se abre en la pestaña **Gabinete**, con un
proyecto elegido en el Inicio. Todo lo que se hace queda guardado solo en el proyecto, y **Ctrl+Z** / **Ctrl+Y**
deshacen y rehacen.

## Cómo está organizado

- **Pestañas arriba**: Puntos · Terreno · Dibujo · Cotas · Parcelas · Análisis · Obra · Vista. Cada una muestra sus
  herramientas en una cinta encima del dibujo y abre su panel a la derecha. **Columna** pasa las herramientas a la
  izquierda, como en las versiones antiguas.
- **Objetos** (a la izquierda, Ctrl+Mayús+O): el árbol del proyecto — puntos y grupos, superficies, capas del CAD,
  parcelas, cotas, perfiles y obra. El ojo muestra u oculta; un clic abre el objeto; doble clic lo acerca.
- **Propiedades y Capas** (a la derecha): lo que está elegido (línea, texto, bloque, parcela, cota, punto u objeto de
  la obra), con los valores para editar; debajo, las capas del dibujo.
- **Línea de comandos** (debajo del dibujo): escriba un comando (L, M, CO, O, TR, DI, PARCELA…; **?** muestra la lista)
  o un punto (`E,N`, `@dE,dN` o `@dist<acimut`). Los atajos de teclado funcionan en cualquier pestaña.

## Puntos y superficies

1. En **Puntos**, importe un CSV/TXT (P,N,E,Z,D o P,E,N,Z,D), escriba puntos o expórtelos. Los **Grupos** eligen
   puntos por código, número o zona y les dan estilo y capa.
2. En **Terreno → Superficies**, cree una superficie a partir de los puntos, de los keypoints de una nube o de un
   LandXML. Marque la que sirve de **terreno** para las carreteras (taludes, transversales y volúmenes).
3. **Edición** corrige la triangulación: girar aristas, eliminar triángulos, quitar puntos, forzar aristas y aplicar
   líneas de rotura. **Ver** controla las curvas de nivel, la ortofoto y lo que se muestra.

## Dibujo, cotas y parcelas

- **Dibujo** es el CAD: polilíneas, círculos, textos, bloques, sombreados, y las herramientas de modificar (mover,
  copiar, girar, simetría, desfase, recortar, alargar, empalme, matriz…), con snaps, orto y rastreo polar (F3, F8, F10,
  F11). Las capas de la Biblioteca dan el color y el tipo de línea. **Importar DXF…** trae un dibujo de ZWCAD o AutoCAD.
- **Cotas** mide y acota distancias, áreas, ángulos, rumbos y coordenadas; las cotas salen en el DXF de la planta.
- **Parcelas**: ＋ Parcela (haga clic dentro de un área cerrada por las líneas del CAD), a partir de una polilínea,
  segregar (por línea, por área o en parcelación) y unir; el **cuadro de áreas** sale en CSV.

## Análisis

- **Volúmenes**: elija la superficie y con qué compararla (otra superficie o un plano), opcionalmente un polígono, y
  pulse **Calcular volúmenes**. El mapa de desmonte y terraplén y el **Informe** (HTML para imprimir en PDF) muestran el
  resultado.
- **Perfiles**: dibuje una línea (o dé coordenadas, o una alineación) para ver el perfil longitudinal en el panel
  inferior, con transversales y volúmenes por transversales.
  La opción **Cerrar los extremos como Civil 3D** suma además medio intervalo más allá del final de la superficie:
  actívela solo para comparar con informes hechos en Civil 3D.

## Obra

- **Carreteras**: directriz por PI con radio y clotoide, rasante por PIV, sección tipo con taludes hasta el terreno,
  transversales, volúmenes y puntos de replanteo (CSV y DXF). Un eje también puede venir de una polilínea de un DXF.
- **Glorietas** y **Enlaces** unen carreteras (glorieta con ramales; intersección en T o cruce con acuerdo de los
  bordes).
- **Drenaje**: colectores y cunetas con pozos, sumideros y desagüe; la comprobación indica dónde la pendiente, el
  recubrimiento o la profundidad no cumplen.
- **Ajustes**: retoques de detalle sobre la obra (cota de un punto o perfil de una línea), que siguen los cambios de
  los parámetros.

## Salidas

**Salidas ▾** reúne las exportaciones: la planta en DXF (superficie, curvas, puntos y dibujo, para el acabado en
ZWCAD), los puntos en CSV, el LandXML, Google Earth (KML) y el informe. Los archivos de intercambio (CSV, TXT,
LandXML, KML) salen siempre con punto decimal, sea cual sea el idioma; los nombres de las capas y los códigos de los
puntos no se traducen.
