# Planificador de vuelos

El Planificador de vuelos organiza planes de vuelo de dron por bloques: se importan los pedidos del cliente, se dibuja
el eje o el área de cada vuelo sobre el satélite y Vértice lo ordena todo en carpetas, con los KML para FlightHub 2, la
lista de autorizaciones por municipio (en Portugal) y el plan de vuelo de cada misión. No depende de los proyectos de
Vértice: cada proyecto de vuelos es una carpeta a elegir (puede estar en el NAS), con el archivo `vertice_voos.json`.

## Empezar

**Nuevo proyecto…** pide el nombre, el código del cliente (entra en el nombre de cada vuelo) y la carpeta donde crearlo.
En la configuración del proyecto se eligen el **País** (zonas UAS y límites), los metros de corredor por lado y la
longitud máxima de un vuelo. **Guardar** (Ctrl+S) actualiza las carpetas, los KML y los CSV; si otra persona guardó
entretanto, no se guarda nada y se pide volver a abrir el proyecto.

## Preparación

1. Cree un **bloque** (por ejemplo "Braga"): queda con la carpeta `01 - Braga`.
2. **Importar pedidos…** lee los KML, KMZ, SHP, GeoJSON o GeoPackage del cliente. Los pedidos quedan en rojo y pasan a
   verde cuando un vuelo los cubre.
3. Dibuje los vuelos:

| Herramienta | Qué hace |
|---|---|
| ✎ Nuevo vuelo (D) | eje de un corredor; Intro, doble clic o botón derecho termina |
| ⬠ Polígono (P) | área de un vuelo; se cierra en el 1.er vértice |
| ▭ Rectángulo (R) | dos clics en un lado y un tercero para el ancho |
| ✂ Dividir (X) | divide el vuelo seleccionado por una recta |
| ✓ Línea ejecutada | dibujada sobre lo que ya se ha volado, marca esos vuelos como volados |

Los vértices se arrastran; un punto blanco en medio de un tramo crea un vértice; el botón derecho lo quita. Con
**Encaje** activado el cursor se engancha a los vértices y lados de los vuelos vecinos (Alt lo desactiva). Ctrl+Z deshace.

**Supr** elimina el vuelo elegido (o el vértice, si hay uno elegido). Eliminar un vuelo o un bloque no pregunta: aparece un
aviso con **Deshacer**, y las carpetas del disco solo cambian al guardar.

Cada vuelo muestra los municipios por los que pasa, las zonas UAS que toca el corredor, las líneas eléctricas de OSM a
menos de 100 m y la tabla de coordenadas de los vértices. **Vuelos de un archivo…** y **Vuelos del CAD del proyecto
vinculado…** crean vuelos a partir de líneas y polígonos ya dibujados.

## Partir un vuelo

**✂ Partir…** divide un vuelo en partes, por minutos por vuelo o por número de partes (por ejemplo una por batería). Los
minutos no cuentan la ida y vuelta desde el despegue. El vuelo original queda igual; cada parte queda en una subcarpeta,
con su plan de vuelo. Si el vuelo cambia, las partes quedan desactualizadas: vuelva a partirlo.

## Plan de vuelo

En la subpestaña **Plan de vuelo** se elige el vuelo y los mismos campos que en Fotogrametría: dron, GSD o altura,
solapes, velocidad, fotos con parada o en movimiento, seguir el terreno (con un proyecto de Vértice vinculado) y a dónde
exportar (DJI Fly, Pilot 2, Litchi). **H despegue** y **▲ Punto de apoyo** se colocan en el mapa; **Sugerir
distribución** reparte los puntos de apoyo. **Exportar** guarda el KMZ (o el CSV de Litchi), el KML, el DXF y los puntos
de apoyo en la carpeta del vuelo.

## Zonas, límites e informe

Los **Datos de base** muestran la CAOP (Portugal) o la malla municipal del IBGE (Brasil), las zonas geográficas UAS del
país (**Actualizar** o **Usar un archivo JSON ED-269 o ED-318 que ya tenga**) y las líneas eléctricas de OSM del
proyecto. Las zonas son una referencia: confirme siempre las zonas y los NOTAM en la fuente oficial antes de volar. En el
panel del bloque, **Informe…** hace el informe de la planificación (HTML y PDF) en la carpeta del bloque.
