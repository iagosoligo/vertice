# Proyecto

La página Proyecto reúne lo que pertenece a un proyecto: las nubes de puntos, la base de puntos, los grupos, la
verificación de los puntos y la exportación a Google Earth. Se abre desde Inicio (abrir un proyecto) o desde la
pestaña Proyecto.

## General

El botón amarillo es el siguiente paso: importar puntos, abrir en el visualizador (hay nube) o abrir en el Gabinete (hay
puntos).

- **Nubes de puntos:** la lista de las nubes del proyecto, con el origen de los puntos de cada una. Añadir une una nube
  ya procesada; "Quitar del proyecto" no elimina la nube. **Llevar nubes a la carpeta del proyecto** mueve los archivos
  de `dados\` a la carpeta `nuvens` del proyecto (con las correcciones y el afinado de cada una).
- **Sistema de coordenadas:** dice en qué sistema están los puntos (no convierte nada). Sin sistema indicado, el
  programa usa PT-TM06 (EPSG 3763) y avisa.
- **Superficie y salidas:** abre la superficie en el Gabinete y muestra la carpeta de salidas. "Dentro del proyecto"
  vuelve a poner las salidas en la subcarpeta `saidas`; "Traer todo aquí…" trae a la carpeta del proyecto lo que esté
  en otros sitios.
- **Quitar de la lista** oculta el proyecto en este ordenador sin eliminar nada. **Eliminar proyecto** mueve la carpeta
  a `projetos\_apagados`, de donde se puede recuperar; las nubes no se eliminan.

## Puntos

Una sola base de puntos: los marcados en el Visor 3D y los de campo importados (GNSS, estación total…), en CSV con
las columnas P, E, N, Z, D (o P, N, E, Z, D). Los números repetidos se renumeran o se ignoran, a elegir. La lista
busca por número, descripción, `PA*` o intervalos (`1001-1010`), y los seleccionados se editan, se exportan o crean
un grupo. El origen de cada punto queda en un campo propio, separado de la descripción.

## Grupos

Conjuntos dinámicos definidos por condiciones (código, origen, números…): un punto nuevo que las cumpla entra solo en
el grupo. Sirven para crear la superficie solo con algunos puntos, seleccionar en el Visor 3D, exportar CSV y forzar
un estilo en el plano. En el plano, gana el grupo más arriba.

## Verificación

**Comprobar ahora** busca problemas en la base (por ejemplo cotas sospechosas o puntos coincidentes). Cada problema puede convertirse en un grupo, para verlo en el Visor 3D o corregirlo de una vez.

## Google Earth

**Exportar KML** guarda en la carpeta de salidas los puntos, el dibujo del Gabinete, las parcelas del SIGEF, los ejes de los perfiles y las curvas de nivel, pegados
al terreno de Google Earth. Necesita el sistema de coordenadas del proyecto.

## Configuración (⚙)

El ⚙ de la barra superior guarda los perfiles de los informes (profesional, empresa, logotipo, código de acreditado
del SIGEF) y elige los módulos que aparecen (SIGEF, Layout, Fotogrametría, Vuelos…). El perfil activo es el que vale
en los informes hasta que se elija otro.
