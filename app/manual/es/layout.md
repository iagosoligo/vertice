# Layout

La página Layout hace hojas de impresión del proyecto (A4 a A0, vertical u horizontal) con líneas, rectángulos,
textos, imágenes y vistas del dibujo. Los layouts quedan en la carpeta `layouts` del proyecto y se guardan solos.

## Herramientas

| Herramienta | Tecla | Qué hace |
|---|---|---|
| Seleccionar | Esc | elegir, mover y escalar; en un sitio vacío, dos clics = rectángulo, arrastrar = lazo (Mayús añade, Ctrl quita) |
| Texto | T | haga clic donde va el texto |
| Rectángulo | R | arrastre el rectángulo |
| Línea | L | haga clic en los puntos; Intro o doble clic termina |
| Imagen | | PNG o JPEG |

Un clic elige el grupo entero (tabla, cajetín, cuadrícula…); **Alt**+clic solo la pieza; **Mayús**+clic añade.
Arrastrar mueve en pasos de 0,5 mm (Alt libre); las flechas mueven 0,5 mm (Mayús 5 mm). Las esquinas escalan
manteniendo la proporción. Ctrl+D duplica, Ctrl+G agrupa, Ctrl+Mayús+G desagrupa, Ctrl+Z / Ctrl+Y deshacen y rehacen.

**Vista:** rueda del ratón para el zoom, botón central o Espacio + arrastrar para mover, **F** ajusta la hoja.

## Vistas del Gabinete y del SIGEF

Una vista es un marco con escala (1:N) que muestra el dibujo del Gabinete o del SIGEF **siempre actual**. En el panel
se eligen la escala, el centro, las capas, los puntos y los números. **Ctrl+arrastrar** dentro de la vista mueve el
dibujo y **Ctrl+rueda** cambia la escala; las esquinas cambian el tamaño del marco.

## Plano del SIGEF

En el SIGEF, "Planta en layout" crea el layout del plano para editarlo aquí. **Actualizar desde el plano del SIGEF**
rehace el plano con los datos actuales y mantiene lo que se editó (bloques movidos, textos cambiados, lo que se borró o
añadió). La **escala del dibujo del plano** puede ser la del SIGEF, automática o 1:N.

## Salidas

**PDF** (igual a lo que se ve) y **DXF** (hoja en mm, 1:1, para acabar en el CAD), en la carpeta de salidas, en
`Layouts`.
