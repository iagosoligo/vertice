# Gabinete

El Gabinete es la página de trabajo de un proyecto: puntos, superficies, dibujo CAD, cotas, parcelas, volúmenes,
perfiles y la obra (carreteras, glorietas, enlaces, drenaje y ajustes). Se abre en la pestaña **Gabinete**, con un
proyecto elegido en el Inicio. Todo lo que se hace queda guardado solo en el proyecto, y **Ctrl+Z** / **Ctrl+Y**
deshacen y rehacen. Vale para todo en cualquier pestaña, en el orden en que se hizo, incluidos los puntos borrados; importar,
escribir y editar puntos del proyecto quedan fuera.

Lo que se puede deshacer se elimina sin preguntar, y abajo aparece un aviso con el botón **Deshacer**. Lo que no tiene vuelta
atrás (superficies, archivos, proyectos) pregunta siempre y dice lo que se pierde. Arriba se ve si está todo guardado;
**Ctrl+S** guarda al momento.

## Cómo está organizado

- **Pestañas arriba**: Puntos · Terreno · Referencias · Dibujo · Cotas · Parcelas · Análisis · Obra · Vista. Cada una muestra sus
  herramientas en una cinta encima del dibujo y abre su panel a la derecha. **Columna** pasa las herramientas a la
  izquierda, como en las versiones antiguas.
- **Objetos** (a la izquierda, Ctrl+Mayús+O): el árbol del proyecto — puntos y grupos, superficies, capas del CAD,
  parcelas, cotas, perfiles, obra y referencias. El ojo muestra u oculta; un clic abre el objeto; doble clic lo acerca.
- **Propiedades y Capas** (a la derecha): lo que está elegido (línea, texto, bloque, parcela, cota, punto u objeto de
  la obra), con los valores para editar; debajo, las capas del dibujo.
  Las Capas se abren solas en Dibujo; en las otras pestañas solo se ve su título, hasta hacer clic en él.
- **Proyecto vacío:** en medio del dibujo aparecen cuatro botones para empezar: importar puntos, escribirlos, importar un
  DXF o sacarlos de la nube.
- **Deshacer, Rehacer y Ver todo** están en la barra de arriba, junto a la hora del último guardado.
- **Línea de comandos** (debajo del dibujo): escriba un comando (L, M, CO, O, TR, DI, PARCELA…; **?** muestra la lista)
  o un punto (`E,N`, `@dE,dN` o `@dist<acimut`). Un clic en la línea muestra las
  últimas respuestas. Los atajos de teclado funcionan en cualquier pestaña.
- **Flecha (Seleccionar)**, al principio de la cinta e igual en todas las pestañas: un clic selecciona; en un sitio
  vacío, dos clics hacen un **rectángulo** y arrastrar hace un **lazo** (hacia la derecha solo lo que está entero
  dentro, hacia la izquierda también lo cruzado). Mayús añade, Ctrl quita. El **filtro** de al lado dice qué se
  selecciona (Todo, Puntos, Dibujo o Cotas) y vale en todas las pestañas. **Supr** borra lo seleccionado; **Esc** deja
  la herramienta y después limpia la selección. El botón central o el derecho mueven la vista.

## Puntos y superficies

1. En **Puntos**, importe un CSV/TXT (P,N,E,Z,D o P,E,N,Z,D), escriba puntos o expórtelos. Los **Grupos** eligen
   puntos por código, número o zona y les dan estilo y capa.
   Desmarcar un grupo oculta sus puntos en la planta; **◉** muestra solo ese grupo.
2. En **Terreno → Superficies**, cree una superficie a partir de los puntos, de los keypoints de una nube o de un
   LandXML. Marque la que sirve de **terreno** para las carreteras (taludes, transversales y volúmenes).
3. **Edición** corrige la triangulación: girar aristas, eliminar triángulos, quitar puntos, forzar aristas y aplicar
   líneas de rotura. **Ver** controla las curvas de nivel y lo que se muestra.

## Referencias y ortofotos

La pestaña **Referencias** tiene todas las imágenes debajo del dibujo, vengan de donde vengan. La lista **En el dibujo** sigue el orden en
que se ven: lo que está más arriba tapa lo que está más abajo, y el satélite queda al final.

- **+ Añadir…** abre una imagen (GeoTIFF, JPG o PNG con coordenadas), un PDF o un DXF. **Elegir ortofoto…** define la ortofoto del proyecto: es una
  sola y sirve para archivos muy grandes.
- En cada una: la casilla la muestra u oculta; la barra cambia la **opacidad**; **◎** la encuadra; **⟳** lee el archivo de nuevo;
  **▲** y **▼** cambian el orden de las imágenes; **Quitar** la quita del proyecto sin borrar el archivo. **Colocar por 2 puntos** coloca una imagen sin
  coordenadas.
- **Hechas de la nube** guarda las ortofotos y los planos generados en este proyecto: **Añadir la imagen** los pone en el dibujo. **Eliminar…** envía los archivos a la
  Papelera de reciclaje de Windows (en una unidad de red se eliminan definitivamente) y quita la imagen del dibujo.
- **Al CAD…**, en la tarjeta de la ortofoto del proyecto, prepara la ortofoto para Civil 3D y ZWCAD, que no abren archivos BigTIFF. Por defecto
  salen bloques JPEG con un DXF que los coloca en su sitio (abra el DXF); también puede salir un solo GeoTIFF
  comprimido. Puede elegir una resolución más ligera o solo la zona visible. Queda en `ortofotos_cad`, en las salidas
  del proyecto.
- **De la nube…** obtiene de la nube una ortofoto a escala, vista desde arriba. Elija la zona, la imagen
  (color real, gris o relieve) y el **realce**, que resalta bordillos, muros, taludes y tejados en la propia imagen. Si
  quiere las líneas en vector, active **Dibujar las aristas como líneas** y **Dibujar los edificios**: salen en un DXF, con
  cota, en capas separadas. Al final, añada la imagen al dibujo e importe las líneas. Revíselas: la vegetación, los
  escombros y los vehículos también dan líneas, y los bordillos bajos pueden faltar en las nubes de dron. Necesita el suelo
  clasificado.
  En la imagen, **Densidad vertical** muestra lo que hay debajo de los tejados: cuanta más altura con puntos hay en un sitio,
  más oscuro queda. Paredes, pilares y postes salen oscuros; suelo y tejados, claros.
  **Dibujar las paredes** las saca también en líneas, incluso debajo de los tejados. Revíselas: contenedores y camiones también salen.
  Las zonas grandes con píxel fino salen divididas en bloques, pero **Añadir la imagen** las inserta enteras, y el DXF también.
  Tardan unos minutos.
  El **Píxel** va de 0,2 a 50 cm. Por debajo de 1 cm solo compensa en nubes muy densas y cerca del escáner: Vértice avisa cuando el
  píxel es más fino que la nube.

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
- Todo en la Obra se guarda solo. En la **sección tipo**, Esc y ✕ preguntan qué hacer si hay cambios sin aplicar.

## Salidas

**Salidas ▾** reúne las exportaciones: la planta en DXF (superficie, curvas, puntos y dibujo, para el acabado en
ZWCAD), los puntos en CSV, el LandXML, Google Earth (KML) y el informe. Los archivos de intercambio (CSV, TXT,
LandXML, KML) salen siempre con punto decimal, sea cual sea el idioma; los nombres de las capas y los códigos de los
puntos no se traducen.
