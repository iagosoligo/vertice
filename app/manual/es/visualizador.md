# Visor 3D

El Visor 3D muestra las nubes del proyecto en 3D (Potree) y sirve para marcar puntos, ver cortes y afinar el suelo.
Los paneles están a la izquierda; el botón derecho del ratón mueve la vista con cualquier herramienta.

## Marcar

El Visualizador se abre con el marcado **desactivado**: actívelo en la barra de arriba, o con **P**, para marcar puntos.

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
se seleccionan aquí. Desmarcar un grupo
oculta sus puntos, también en los perfiles y en el corte horizontal; **◉** muestra solo ese grupo.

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
- **Plano para el CAD:** al final de esa ventana, guarda el corte como imagen a escala y DXF, con las paredes ya
  dibujadas (los pilares redondos y las curvas salen como círculos y arcos). Elija la zona, el píxel y el color y pulse **Generar**. Revise las paredes: los muebles y las zonas sin puntos
  dan líneas de más o huecos. En las plantas altas use la cota fija. En el Gabinete, está en Referencias → **Hechas de la nube**.
- **Fachada o sección para el CAD:** abra el perfil a lo largo de la fachada (A a su izquierda) con 1 a 2 m de ancho y
  pulse **Al CAD…**. Para una sección del edificio, use de 10 a 20 cm. Se obtiene una imagen a escala y un DXF con las
  líneas, donde X es la distancia desde A e Y es la cota.
- **Pilas de madera** (**Medir pilas…**): el volumen de cada columna de troncos es el área del contorno en el perfil × el
  espesor (la longitud de los troncos).
  1. **Perfil de la columna:** dos clics en la nube a lo largo de la columna, empezando y terminando en el suelo, un poco por fuera.
     Si la pila hace curva, use **Perfil curvo**: haga clic en los vértices por el **medio** de la columna y termine con Enter o el
     botón derecho. El perfil sale desenrollado a lo largo de esa polilínea. En el bloque Perfil, **Perfil por polilínea** hace lo mismo para cualquier cosa.
  2. **Sugerir contorno** lo propone por los puntos, con la base recta entre el suelo de los dos extremos; compruébelo siempre. O
     **Dibujar contorno**: haga clic alrededor (se ajusta a los puntos; Shift: libre) y cierre con Enter o en el primer vértice.
  3. Corrija: arrastrar un vértice lo mueve, arrastrar el medio de un lado crea otro, el botón derecho lo elimina.
  4. Escriba el **Espesor (m)** y pase a la siguiente con **Columna ▶**, que avanza un espesor hacia el lado.
  La tabla da los parciales, el subtotal por pila y el total. El volumen es el **apilado**, con los huecos; escriba el coeficiente
  de la pila para tener también el sólido. **Exportar todo** guarda un Excel con fórmulas, dos DXF y un informe con imágenes: deje
  la vista 3D como quiere verla en el informe.

## Suelo

**Refinar y corregir el suelo:** elija una zona, vea el resultado del afinado y corríjalo con polígonos ("pasa a
suelo" o "deja de ser suelo") antes de aplicarlo a la nube entera. Las correcciones guardadas valen en los keypoints
y en el afinado de la nube entera.
