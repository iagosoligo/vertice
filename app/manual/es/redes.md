# Redes

La pestaña Redes ajusta poligonales y redes de estación total por mínimos cuadrados: planimetría en 2D y cotas por
desniveles trigonométricos. Cada proyecto puede tener varias redes (bloques); los datos quedan en la carpeta `redes` del
proyecto. La pestaña es un módulo opcional (⚙ → Módulos → Redes).

## Crear una red

**Nueva red** crea una red vacía, para introducir las observaciones a mano. También se puede empezar por:

| Botón | Qué lee |
|---|---|
| Importar libreta (.fbk)… | la libreta de Civil 3D: puntos conocidos, estaciones y lecturas |
| Observaciones (CSV/TXT) | las observaciones exportadas por la estación total; las columnas se confirman en un cuadro |

Las lecturas también se pegan desde la hoja de cálculo en la libreta (punto, Hz, cenital, distancia, hp, separados por
tabulación). Los puntos conocidos pueden venir de los puntos del proyecto o de la base de la pestaña GNSS.

## Puntos conocidos

- **Fijo:** no se mueve.
- **Ponderado:** entra con su σ (por defecto 2 cm en planta y 3 cm en cota) y el ajuste puede corregirlo.
- **Libre:** solo coordenadas aproximadas.

**Congelar** pasa los puntos ajustados a fijos para los ajustes siguientes (para trabajar por tramos). Un punto
congelado no se mueve ni se elimina sin descongelarlo.

## Libreta

Cada estación tiene el punto estacionado, el hi y las lecturas (punto visado, Hz, cenital, distancia, hp). Estación
libre: el punto estacionado es nuevo. Espalda y frente: estacione en un punto conocido. Las lecturas CI/CD y las series
repetidas se promedian. La casilla **Act.** desactiva una lectura sin eliminarla. Las desviaciones típicas del
instrumento (σ Hz, σ cenital, σ D, centrado y alturas) se ajustan por red.

**Deshacer** y **Rehacer** están arriba (Ctrl+Z y Ctrl+Y) y valen para lo que se escribe en la red elegida. La ✕ quita al momento
el punto, la lectura o la estación y muestra un aviso con **Deshacer**. Congelar y descongelar no se deshacen así; eliminar la
red entera siempre pregunta.

## Ajustar

**Ajustar** calcula la red. El resultado muestra, para la planimetría y la altimetría, el σ₀ y la prueba χ², los
avisos, las **lecturas sospechosas** (con **Desactivar**) y los puntos ajustados con el σ y las elipses al 95 %. A la
derecha queda el esquema de la red. Una lectura que no cierra por más de 1 m queda fuera del ajuste, con un aviso para
comprobar el nombre del punto; en un desnivel que cierra con otra altura de prisma aparece la pista "cierra con prisma de…".

| Botón | Qué hace |
|---|---|
| Probar fijos | vuelve a ajustar con cada fijo o ponderado suelto, uno a uno: un control malo se mueve mucho |
| Comparar… | compara los puntos ajustados con un TXT/CSV de coordenadas (por el nombre o por el punto a menos de 0,5 m) |
| Exportar CSV / TXT | coordenadas ajustadas (CSV con `;`, TXT con `,`, siempre con punto decimal) |
| Enviar a los puntos | añade los puntos ajustados a los puntos del proyecto |
| Informe… | informe HTML A4 con el ajuste completo |

## Reseñas

**Reseñas…** hace un cuaderno en PDF con una página por vértice: hasta 3 logotipos y el título, las coordenadas con el
σ, la localización en ortofoto, dos fotografías (buscadas en la carpeta elegida como `<nome>.jpg` y `<nome>-2.jpg`) y el
esquema de la red. El PK viene del eje de una carretera de la obra o se escribe a mano. La carpeta de las fotografías
solo se lee.
