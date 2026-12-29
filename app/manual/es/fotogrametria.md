# Fotogrametría

La pestaña Fotogrametría trata las fotos de dron: puntos de apoyo, procesamiento con OpenDroneMap (gratuito) o
Agisoft Metashape Professional, y los resultados (nube, ortomosaico, MDS/MDT). Es un módulo a elegir (⚙ → Módulos).
La planificación de vuelos pasó a la pestaña Vuelos; el planificador antiguo de este proyecto sigue disponible.

## Vuelo

Un vuelo es una carpeta de fotos de dron. Las fotos se quedan donde están; el programa solo lee la posición y la cámara
de cada una. El mapa muestra el centro de cada foto: haga clic en una para verla y, si está movida o fuera de la zona,
excluirla del procesamiento.

## Puntos de apoyo

Las dianas medidas en el campo entran como puntos del proyecto (o con **Importar CSV de las dianas…**). Añádalas al
vuelo como **apoyo** (van al ajuste) o **verificación** (quedan fuera y miden la precisión al final). Se recomiendan
al menos 5 de apoyo, repartidas por el área y no en línea.

**Marcar en las fotos:** haga clic en el centro de la diana; el programa busca el cruce del damero hasta 3 px
alrededor.

| Tecla | Qué hace |
|---|---|
| Mayús+clic | marca sin afinar |
| F | afina otra vez |
| ← → | foto anterior / siguiente |
| L | lupa |
| Supr | quita la marca |

Lo ideal son 3 a 5 fotos marcadas por punto.

Al eliminar un vuelo se elige entre **Eliminar todo** y **Eliminar y dejar la carpeta** (la carpeta de trabajo de ODM); Cancelar no hace nada.

## Procesar

Elija el motor y el perfil de calidad. Para ODM, indique el `run.bat` de la carpeta donde se instaló; para Metashape,
`metashape.exe`. Los campos vacíos usan el valor habitual. Con obturador electrónico en movimiento, active la
corrección del *rolling shutter*. El procesamiento se ejecuta en segundo plano y se puede cancelar.

## Resultados

**Traer al proyecto** añade la nube (que sigue al procesamiento normal: suelo, COPC) y el MDS/MDT. El **Ortomosaico**
se genera en un GeoTIFF único (para SIG) o en hojas JPEG con DXF (para ZWCAD y Civil 3D). **Ajuste** muestra los
errores en los puntos de apoyo y de verificación; **Precisión (cotas en el MDS)** los compara con el MDS y la nube.
**Limpiar carpeta de trabajo** elimina los intermedios (decenas de GB) y deja los resultados.
