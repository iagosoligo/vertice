# Visor 3D

El Visor 3D muestra las nubes del proyecto en 3D (Potree) y sirve para marcar puntos, ver cortes y afinar el suelo.
Los paneles están a la izquierda; el botón derecho del ratón mueve la vista con cualquier herramienta.

## Marcar

Elija un código (o escriba una descripción) y haga clic en la nube para crear un punto. Las teclas que muestra el
panel eligen el código y **P** activa o desactiva el marcado.

| Tecla | Qué hace |
|---|---|
| Mayús+clic | usa la cota exacta del punto pulsado |
| Alt + arrastrar | mueve un punto marcado (Esc cancela) |
| Ctrl+Z / Ctrl+Y | deshacer / rehacer |

**Cómo se calcula la cota:** por la regla de cada código (Biblioteca) o, para todos, exacta, mediana del suelo, más
alta o más baja en un radio alrededor del clic. En un escalón (bordillo, murete), los códigos con cota "más alta"
quedan con el lado de arriba.

## Puntos y grupos

La lista de los puntos marcados e importados: buscar, seleccionar, cambiar la descripción o el origen, exportar
CSV/TXT (siempre con punto decimal) y **Archivar** (los quita de la nube y de la exportación, guardándolos aparte para
reponerlos). Los puntos importados se editan en la página Proyecto. Los grupos del proyecto se muestran, se ocultan y
se seleccionan aquí.

## Capas y vista

Activar y desactivar nubes y clases, color (real, intensidad, clasificación, color único), tamaño de los puntos,
vista desde arriba sin perspectiva, keypoints y el atajo **Abrir en Registro**.

## Cortes

- **Perfil:** dos clics abren el perfil vertical entre ellos, en una ventana a resolución completa donde también se
  puede marcar.
- **Caja de corte 3D:** solo lo que está dentro queda visible y se puede marcar; los tiradores mueven, estiran y giran
  la caja.
- **Corte horizontal:** la nube vista desde arriba solo entre dos alturas; las paredes quedan como líneas y las
  esquinas nítidas.

## Suelo

**Refinar y corregir el suelo:** elija una zona, vea el resultado del afinado y corríjalo con polígonos ("pasa a
suelo" o "deja de ser suelo") antes de aplicarlo a la nube entera. Las correcciones guardadas valen en los keypoints
y en el afinado de la nube entera.
