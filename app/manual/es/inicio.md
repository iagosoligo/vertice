# Inicio

Inicio es la primera página de Vértice. Aquí están los **proyectos** (una obra con sus nubes, puntos y superficies)
y las **nubes de puntos** ya procesadas. Las pestañas de arriba llevan al resto del programa; las que necesitan un
proyecto quedan en gris hasta que abra uno.

A la vista quedan las páginas de todos los días; las demás están en el menú **Más**. La chincheta de cada una la fija en
la barra.

## Crear un proyecto

1. Pulse **Nuevo proyecto**.
2. Dele un nombre (sin tildes ni espacios: el programa lo ajusta solo) y elija el **sistema de coordenadas** de los
   puntos, por su código EPSG (por ejemplo 25830 para ETRS89 / UTM 30N o 3763 para PT-TM06/ETRS89).
3. Elija dónde crearlo: en la carpeta del programa o en otra carpeta, por ejemplo en su unidad en la nube.
4. Marque las nubes que ya quiere en el proyecto (también se añaden después) y pulse **Crear proyecto**.

El sistema de coordenadas no convierte nada: solo indica en qué sistema están los puntos, para el KML, el SIGEF, la
imagen de satélite y los vuelos.

## Abrir proyectos de otra carpeta

Si los proyectos están en una unidad en la nube o se crearon en otro ordenador, use **Abrir proyectos de una
carpeta…** en la lista de proyectos. Elija la carpeta de un proyecto o una carpeta con varios. No se copia ni se
elimina nada: el programa solo pasa a mostrarlos en Inicio.

## Procesar una nube

1. Pulse **Procesar nueva nube** y elija el archivo de la nube: **LAS**, **LAZ**, **E57**, **PTX**, **PTS**, **PLY**, **PCD** o texto (**XYZ**, **TXT**, **CSV**).
2. Elija el **tipo de levantamiento** (dron, LiDAR móvil, escáner láser fijo...): define los valores de la
   clasificación del suelo. Las **opciones avanzadas** solo hacen falta en casos difíciles.
   Si solo quiere la nube para ver y medir, desmarque **Clasificar el suelo y quitar el ruido**: es más rápido y la
   clasificación que ya tenga el archivo se mantiene.
3. Pulse **Procesar** para empezar ya, o **Añadir a la cola** para procesarla cuando le toque.

Para varias nubes a la vez, use **Elegir varios (cola)**: todas entran en la cola con las mismas opciones.

## La cola de procesamiento

La cola procesa una nube cada vez, sola; puede dejarla trabajando de noche. Mientras haya trabajo el ordenador no se
suspende, pero la ventana de Vértice tiene que quedar abierta.

| Botón | Qué hace |
|---|---|
| Pausar | la nube en marcha termina y la siguiente no empieza |
| Quitar las hechas | quita de la lista las tareas terminadas |
| Subir / Bajar | cambia el orden de las que esperan |
| Quitar de la cola | quita una tarea que aún no ha empezado |

## Refinar el suelo

En la tarjeta de una nube, **Refinar suelo** corrige la clasificación existente sin volver a procesar: quita del suelo
los escombros y la vegetación baja y le devuelve lo que quedó fuera junto a él. Tarda minutos. **Restaurar la
clasificación original** deshace el refinado.

## El idioma

El idioma se elige en la esquina de Inicio (y también en la ventana **Acerca de Vértice**). La página vuelve a abrirse
enseguida en el idioma elegido. Los archivos que el programa guarda para otros programas (CSV, LandXML, KML) usan
siempre el punto decimal, sea cual sea el idioma.
