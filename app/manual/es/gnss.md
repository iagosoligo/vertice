# GNSS

La pestaña GNSS hace el posprocesamiento de levantamientos GNSS estáticos: lee los RINEX de la base, descarga las
estaciones de referencia (RBMC en Brasil, ReNEP en Portugal) y calcula la posición de la base por triangulación o por
PPP. Los datos quedan en el proyecto, en la carpeta `gnss`; los RINEX originales nunca cambian. Los tiempos están
siempre en tiempo GPS.

## Antes de empezar

El GNSS necesita algunas herramientas y listas (RTKLIB, antenas, estaciones, geoide). El instalador ya trae casi todo; lo que
falte se descarga solo la primera vez que abre esta pestaña, con internet (unos 60 MB). Una franja muestra el avance; si
falla, pulse **Intentar de nuevo**. La pestaña es un módulo opcional (⚙ → Módulos → GNSS).

## Importar una sesión

**Importar RINEX…** acepta RINEX 2.11 y 3.x, también comprimidos (`.gz`, `.zip`) y Hatanaka (`.crx`). El panel muestra
el marcador, el receptor, la antena y la altura (que se puede corregir), la posición aproximada, el inicio, el fin, la
duración, el intervalo y los sistemas. Sin posición aproximada en la cabecera no hay mapa ni estaciones sugeridas.

## Estaciones de referencia

El mapa muestra la sesión (●) y las estaciones más cercanas (▲ RBMC en verde, ReNEP en azul). Al importar se marcan las
tres más cercanas, hasta 500 km; haga clic en una estación, en el mapa o en la lista, para marcarla o desmarcarla. No se
mezclan RBMC y ReNEP, ni estaciones del continente y de las islas, en la misma base.

**Descargar** trae, para la ventana de la sesión (con 10 minutos de margen), los RINEX de las estaciones marcadas, las
efemérides transmitidas del IGS y el ANTEX. Quedan en una caché compartida por los proyectos; cada archivo muestra ✓ o ✗
con el motivo.

## Verificación

**Verificar** calcula la posición simple (solo GPS) a lo largo de la sesión y muestra si la antena estuvo **quieta** ✓
o **se movió** ⚠, con un gráfico del desplazamiento en planimetría y de la altura, los períodos quietos, los huecos en
los datos y los satélites. También se hace sola al procesar. Una sesión en la que la antena se movió no se calcula
entera como estática (daría errores de metros): pulse **Usar** en un período quieto, o marque **Calcular de todos
modos** en las opciones.

## Opciones de procesamiento

Por defecto todo está en **Automático**, que es lo recomendado:

- solo GPS (otras constelaciones estropean los vectores largos con algunos receptores);
- vectores de menos de 10 km: ionosfera transmitida (Klobuchar) y troposfera de Saastamoinen; los más largos:
  ionosfera y retardo cenital estimados;
- ambigüedades fix-and-hold con ratio 3; máscara de 15° (10° en el PPP); intervalo de 30 s en sesiones de 1 h o más.

En **Opciones de procesamiento** puede cambiar las constelaciones, la ventana de cálculo (tiempo GPS), la máscara, el
intervalo, la ionosfera, la troposfera, las ambigüedades y el ratio, y cómo se midió la altura (vertical al ARP,
vertical al centro de fase, o inclinada hasta el borde con el radio de la antena). Si la antena no está en el ANTEX,
indique el centro de fase sobre el ARP. Las opciones se guardan en la sesión y aparecen en el resultado y en el
informe; **Restablecer el automático** vuelve al predeterminado.

## Satélites × tiempo

Cada sesión muestra un gráfico con una fila por satélite a lo largo del tiempo: el color es la señal (verde ≥ 40,
naranja 30–40, rojo < 30 dB-Hz), los trazos blancos son saltos de ciclo y las líneas azules la ventana de cálculo.
**Arrastre** en una fila para cortar ese satélite en ese periodo, **haga clic en el nombre** para quitarlo entero y
**haga clic en un corte** para deshacerlo. Los cortes quedan en las opciones de la sesión y se aplican a una copia del
RINEX al procesar de nuevo (la base, el PPP o el rover; en el rover también los cortes de la base); el archivo original
no cambia. Solo para RINEX 3.

## Coordenada conocida de la base

Si ya tiene la coordenada del hito (monografía, IBGE-PPP, trabajo anterior), escriba el E, el N y la altura en **Coordenada
conocida** y pulse **Fijar la base**. No necesita triangulación ni PPP: los rovers y los RTK pasan a calcularse a partir de
ella, y las efemérides se descargan solas. El E y el N van en el sistema indicado; la altura puede ser la elipsoidal o la
altitud del geoide. Si hay triangulación o PPP, muestra la diferencia, para detectar errores. En **Ajustar en red…**, una base
así queda fija y las otras se ajustan a ella. **Dejar de fijar** vuelve al cálculo automático.

## Procesar la base

| Botón | Qué hace |
|---|---|
| Procesar la base | un vector del RTKLIB por estación marcada, las épocas con el VEMOS (RBMC) y el ajuste por mínimos cuadrados |
| PPP | PPP estático con las órbitas y relojes del IGS; solo GPS, necesita 4 h o más |
| Informe… | informe HTML del procesamiento (se abre en el navegador y se imprime en PDF) |
| IBGE-PPP… | abre la página del IBGE-PPP y muestra el RINEX en el Explorador (Brasil) |

El resultado da σ₀, la prueba χ², los residuos de cada estación y la coordenada final con sus precisiones. Una estación
que **tira mal** aparece señalada: desmárquela y procese de nuevo. Con dos estaciones no se distingue cuál está mal; con
una, no hay redundancia.

La **posición usada en campo** (E, N y h elipsoidal) sirve para comparar antes y después; vacía, se usa la de la
cabecera del RINEX. Con triangulación y PPP hechos, el panel muestra también la diferencia **Triangulación − PPP**.

En Brasil, el PPP se **corrige con las RBMC vecinas**: se calcula el PPP de las estaciones marcadas (o de las 3 más cercanas)
con el día completo y se descuenta, en planta, la diferencia con las coordenadas oficiales. Sin esto queda un desvío de
algunos centímetros, del modelo de velocidades. Descarga un archivo por estación; se desactiva en las opciones de procesamiento.

**Ajustar en red…** (en la lista, con dos o más bases procesadas) une las bases que grabaron al mismo tiempo con vectores
cortos y ajusta todo junto. Las bases quedan coherentes entre sí; la posición absoluta mejora poco. Nada cambia hasta
**Aceptar las coordenadas de la red**, y **Volver a las coordenadas anteriores** lo deshace. Si avisa que los vectores no
concuerdan, revise primero las triangulaciones: la red repartiría el error de una entre las otras.
Si ocupó el **mismo hito en días diferentes**, márquelo: la red une las ocupaciones en un solo punto y muestra cuánto
diferían (una altura de antena mal escrita se ve aquí). El mapa muestra los vectores e **Informe…** abre el ajuste listo para
imprimir.

**Procesar todas las bases** (en la lista, con dos o más) triangula cada una, descargando lo que falta.
Cuando una estación tira mal, **Quitar … y procesar de nuevo** dice cuánto cambió la base sin ella.

**Satélites sospechosos** aparece cuando los vectores no concuerdan o no se fijan y hay satélites con malos datos. **Probar
sin ellos** calcula de nuevo sin guardar y compara; solo se recomienda aplicar si los vectores concuerdan mucho mejor,
porque cortar satélites también puede empeorar. Necesita dos estaciones o más.

El **Control por partes**, debajo de cada resultado, calcula la misma sesión en 2 o 3 partes y muestra cuánto se aparta
cada una del resultado completo. Diferencias grandes indican que la coordenada depende de la hora en que se midió. No
detecta errores iguales en todas las partes, como una altura de antena equivocada. Necesita 40 min en la triangulación y 2 h en el PPP.

La **Comparación** reúne el PPP, la triangulación y el **IBGE-PPP**: escriba el E, N y h del informe del IBGE para ver
las diferencias (también van al informe).

## Puntos del rover

Después de procesar la base, importe los RINEX del rover (puede elegir varios a la vez). Un archivo que quepa en la
ventana de una base (a menos de 50 km y con la mitad de la duración como máximo) entra como **rover** de esa base y
aparece debajo de ella en la lista; la **Función** de cada sesión se cambia en el panel (Base o Rover, y qué base).

- **Procesar el rover** (o **Procesar todos** en la base) calcula un vector de RTKLIB desde la base, fija, hasta el
  punto, en la ventana en que ambos grabaron, con las opciones de procesamiento del rover y la altura de antena de
  cada uno.
- La solución de fase se confirma con la del **código diferencial (DGPS)**. Si no coinciden (más de 3 m en planta o
  6 m en altura), el punto queda con la solución DGPS, marcada en rojo y con precisión de metros. Ocurre con
  ambigüedades mal fijadas o con el rover bajo árboles: el panel muestra la señal L1 del rover y de la base y avisa
  cuando la del rover es mucho más baja.
- En la base, **Coordenada de la base para los rovers** elige qué coordenada de la base se usa: triangulación, PPP
  de Vértice o IBGE-PPP escrito a mano (en Automático: la conocida; si no, IBGE-PPP, triangulación o PPP). Cambiar la elección
  cambia al momento todos los puntos, sin procesar de nuevo.
- La tabla **Puntos (rovers)** de la base muestra la base y los puntos, con la solución, E/N/h y σ; el **Informe** de
  la base incluye la sección de los puntos.

La verificación de un rover solo avisa (no impide el cálculo): las ocupaciones cortas y con señal débil hacen que la
posición simple parezca movimiento.

## Puntos RTK y salidas

**Importar RTK…** lee el CSV de la colectora (con cabecera: Nombre, Latitud/Longitud o Norte/Este, Altitud, Solución,
HRMS/VRMS y la base de cada punto) o un CSV simple (nombre, N, E, h). Los puntos se agrupan por la base usada en campo;
cada grupo se vincula solo a la base procesada a menos de 50 m (o se elige a mano). Cada punto se desplaza con el
**Δ = base corregida − base usada en el RTK** (E, N y altura elipsoidal); si la base corregida cambia (por ejemplo al
escribir el IBGE-PPP), los puntos la siguen. En un CSV sin la base, escriba E, N y h de la base usada en campo. Un grupo
medido desde una estación de la red, sin base procesada cerca, queda **sin traslación**. El **Informe** muestra el Δ y
cada punto antes y después.

**Altitudes:** junto a la altura elipsoidal aparece la altitud por el geoide oficial: hgeoHNOR2025 del IBGE en Brasil
(o el hgeoHNOR2020, para rehacer trabajos antiguos) y GeodPT08 en Portugal continental. El CSV lleva las dos; en el TXT y
en los puntos del proyecto se elige cuál va en Z. Para el SIGEF es siempre la altura elipsoidal.

**Puntos finales** reúne las bases, los rovers y los puntos RTK, con el método del SIGEF (PG1 estático, PG8 DGPS,
PG6 RTK, PG9 PPP) y las precisiones:
- **Exportar CSV / TXT** (en `gnss/saidas/` del proyecto, con punto decimal);
- **Enviar a los puntos del proyecto**: entran como una importación "GNSS"; enviar de nuevo la sustituye;
- **Enviar al SIGEF**: los σ y el método de cada punto; los vértices creados sobre esos puntos los reciben (recargue la
  pestaña SIGEF si está abierta).

## Marcos de referencia

- **RBMC:** resultado en SIRGAS2000, época 2000,4 (las estaciones y la base pasan por la época de la sesión con el VEMOS).
- **ReNEP:** ETRS89 (PT-TM06) en el continente; ITRF93/PTRA08 en Madeira y Azores.
- **PPP:** SIRGAS2000 en Brasil y ETRS89 en Portugal continental. Los productos finales del IGS salen meses después;
  hasta entonces se usan los rápidos (diferencia de milímetros). Cuando salen las finales, Vértice avisa en la sesión, con un botón para calcular de nuevo.
