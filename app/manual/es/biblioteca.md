# Biblioteca

La Biblioteca guarda las reglas compartidas por todos los proyectos: lo que hace cada código de punto, los estilos,
los bloques, las capas y la configuración del dibujo. Tiene cinco modos: **Códigos de puntos · Estilos · Bloques ·
Capas · Dibujo**.

## Códigos de puntos

Los puntos cuya primera palabra de la descripción encaja en un código quedan con su capa y sus estilos. Los códigos
aceptan `*` y `?` (por ejemplo `AR*` o `POSTE?`); gana el primero que encaja, así que el orden cuenta. Para cada
código:

- capa, estilo de punto y estilo de etiqueta;
- cómo se calcula la cota al marcar (exacta, mediana del suelo, más alta, más baja);
- la **tecla** del atajo en el picker del Visor 3D.

**Probar una descripción** muestra qué código la recoge. Los puntos con códigos que no están aquí usan el estilo
general.

## Estilos

Estilos de punto (X, cruz, círculo, bloque, X + bloque, sin símbolo) y de etiqueta (los campos, en el orden en que
aparecen). Un estilo lo usan tantos códigos como quiera: cambiándolo aquí, cambian todos.

## Bloques

Los bloques compartidos por todos los proyectos: importados de un DXF (dibujados en ZWCAD con BLOCK) o guardados
desde el CAD del Gabinete. Sirven de símbolo de punto en los estilos y se pueden insertar en el CAD.

## Capas

Las capas predeterminadas (nombre, color y tipo de línea), usadas en el DXF y propuestas en el CAD, los códigos,
grupos y cotas. **Traer las capas de los códigos** añade las que faltan.

## Dibujo

La escala del dibujo del plano y las alturas de texto, en mm en el papel, para puntos, parcelas, perfiles y el dibujo
CAD. Opción: **etiquetas de los puntos como atributos de bloque** (editables en ZWCAD con ATTEDIT).

**Restablecer predeterminado** vuelve a la biblioteca de origen (queda una copia `.bak` de la actual).
