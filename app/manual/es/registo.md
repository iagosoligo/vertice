# Registro

La pestaña Registro une y georreferencia nubes (sobre todo lecturas SLAM) y corrige la deriva de una lectura con los
puntos de la estación. Solo funciona con un proyecto abierto. Los archivos de las nubes no cambian mientras se
trabaja: cada nube tiene una matriz guardada en `registo.json` y el 3D la muestra ya transformada.

## Grupos

Las nubes se organizan en un árbol de grupos, como los *clusters* de otros programas. **▣ Agrupar las activadas** une
las nubes visibles en un grupo nuevo; también se pueden arrastrar nubes y grupos dentro de un grupo. Se registra de
abajo arriba: primero los bloques de lecturas, después el grupo que los une y, por último, la georreferenciación. El
**ancla** (⚓) queda fija en los métodos internos.

**Deshacer** y **Rehacer** están arriba (Ctrl+Z y Ctrl+Y); en Trayectoria valen para sus puntos. El marcado empieza apagado: la
tecla P lo enciende.

## Registrar un grupo

Elija el método y pulse **Registrar**. Solo se mueve lo que está dentro del grupo.

| Método | Qué hace |
|---|---|
| Aproximado | busca solo la posición de cada pieza (rumbo y traslación) y afina por ICP; ⚠ por debajo de 1,15 de confianza |
| Nube a nube | mide por ICP los pares que se superponen y ajusta todas las piezas a la vez |
| Puntos comunes | el mismo punto marcado en dos piezas; ajuste en bloque |
| Georreferenciar | con los puntos de control (GNSS, estación total); "usar" desactivado = solo validación |

El resultado muestra el σ0, el peor par, el peor punto, la validación y los avisos. Una observación que nada más
comprueba aparece como **sin control**. Registrado, el grupo queda bloqueado; **↶ Volver a antes de este registro**
lo repone todo. **Guardar** crea nubes nuevas en la posición actual (las originales quedan como están).

## Partir en tramos

Una lectura SLAM deriva a lo largo del recorrido. **✂ Partir en tramos…** la divide por el orden del recorrido
(GpsTime); cada tramo pasa a ser una pieza, unida a los vecinos por juntas que la dejan doblarse.

## Trayectoria

Corrige la deriva de una lectura SLAM solo con los puntos de la estación: elegir la lectura → **Preparar** → importar
los puntos de la estación (CSV) → **＋ Marcar diana** → **Calcular** → **Aplicar**. Cada diana es de apoyo o de
verificación (las de verificación dan el EMC honesto).

- **Por espacio** (predeterminado): para el SLAM que cerró el recorrido; el mismo sitio lleva siempre la misma corrección.
- **Por tiempo:** para el SLAM que no cerró el recorrido; cada punto se corrige por el instante en que se vio.

La nube corregida se guarda junto a la original, con un informe.
