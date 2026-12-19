# SIGEF

La pestaña SIGEF prepara la certificación de inmuebles rurales en Brasil para el INCRA: parcelas, vértices con los
códigos del acreditado, colindantes, la planilla oficial, las memorias y los planos. Los datos quedan en el proyecto,
en `sigef.json`.

## Antes de empezar

1. En **Acreditado**, escriba el código (3 o 4 caracteres) y haga clic en **Guardar acreditado**. El código y los
   contadores (**Próximo M**, **P** y **V**) son de este ordenador y valen para todos los proyectos: un número ya dado
   nunca se repite.
2. En **Inmueble**, elija el **Sistema de coordenadas de los puntos** (por ejemplo SIRGAS 2000 / UTM 23S). Sin él, el
   programa usa el PT-TM06 y los puntos caen en el lugar equivocado.
3. Rellene el titular, la denominación, la matrícula, el CNS del registro (la lupa lo busca en el CNJ) y el municipio.
4. Los puntos del levantamiento vienen del proyecto. **Importar puntos…** añade un CSV/TXT; **Importar sigmas…** lee
   las precisiones del informe del procesamiento GNSS o de la poligonal.

## Dibujar las parcelas

| Herramienta | Qué hace |
|---|---|
| ＋ Nueva parcela (N) | haga clic en los vértices por orden; clic en el primero (o Enter) para cerrar |
| Colindante (C) | elija lados de una parcela e indique quién colinda y el tipo de límite |
| Desmembrar | divide una parcela por una línea, por un área o en varios lotes a lo largo del frente |
| Unir (U) | junta dos parcelas vecinas en una sola |
| Matrícula | pega la descripción de la matrícula (acimuts o rumbos y distancias), muestra el cierre y el área y la pasa a parcela |
| Servidumbre | dibuja el eje de un camino de servidumbre; la franja tiene memoria y tabla propias |

Cada vértice tiene tipo (M, P o V), método de posicionamiento y sigmas. Los vértices que caen en un punto del
levantamiento quedan unidos a él. **Asignar códigos** da los números del acreditado a todos los vértices que aún no los
tienen; antes, revise los tipos, porque los números dados no se vuelven a usar.

El cuadro **Pendientes** lista lo que falta (códigos, sigmas, colindantes, tipos de límite). Haga clic en una fila para
verla en el mapa. Ctrl+Z deshace; **Guardar** (Ctrl+S) guarda el inmueble.

## Parcelas certificadas

**Descargar del INCRA** trae del GeoPortal del INCRA las parcelas ya certificadas en un radio de 5 km del
levantamiento. **Importar archivo…** acepta el shapefile del SIGEF, KML, GeoJSON o GeoPackage. Una parcela certificada
puede pasar a colindante o dar sus vértices al proyecto; **Traer del SIGEF** busca sus códigos, altitudes y sigmas
(el SIGEF puede pedir su CAPTCHA).

## Salidas

En **Salidas**, elija las parcelas (**Generar para**) y haga clic en **Generar todo**: la planilla `.ods` (plantilla
oficial), la memoria de cada parcela (HTML, PDF y Word) y el plano (DXF a escala y PDF). También están **Solo la
planilla**, **Solo el plano**, el **SIG-RI** (shapefile para el Mapa del Registro de Inmuebles del ONR) y el **Plano en
layout**, que se termina en la página Layout. Todo va a la carpeta de salidas del proyecto, en `SIGEF`.

La planilla, las memorias y los planos salen siempre en portugués de Brasil, porque son documentos para el INCRA y el
registro, sea cual sea el idioma del programa.

## Documentos y notas devolutivas

- **Documentos**: guarde los datos de las solicitudes y declaraciones y haga clic en **Generar documentos…** para
  rellenar sus plantillas Word (`.docx` con campos como `{{proprietario.nome}}`). La lista de campos está en la ventana.
- **Nota devolutiva**: pegue el texto de la nota del registro (o abra el PDF), separe las exigencias, vea lo que el
  proyecto ya tiene para cada una, escriba la respuesta (hay borradores, en portugués) y genere el oficio de respuesta
  en PDF y Word.
