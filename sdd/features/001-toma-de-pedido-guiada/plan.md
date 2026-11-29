---
feature: 001-toma-de-pedido-guiada
fase: plan
estado: aprobado        # borrador | en-revision | aprobado
design: ./design.md     # debe estar aprobado
rama: feat/001-toma-de-pedido-guiada
creado: 2026-11-28
aprobado: 2026-11-28
---

# Plan: Toma de pedido guiada

> Parte el `design.md` aprobado en tareas pequeñas y ordenadas. Cada tarea deja la app funcionando y se puede verificar sola. Aquí no se toman decisiones de diseño nuevas; si aparece una, se vuelve a `design.md`.

## 1. Preparación

- [ ] Rama `feat/001-toma-de-pedido-guiada` creada desde `feat/danielvaldes` (que ya tiene la 004). Al terminar: merge en `feat/danielvaldes`, fast-forward a `main` sin PR y `railway up`, según el flujo acordado con el usuario.
- [ ] Copia de producción: la del 2026-11-28 en `C:\pos-pruebas-001\` con el menú de ejemplo cargado (`cargar-menu-inicial.js` + `menu-inicial.ejemplo.json --aplicar`), para tener fresas con tamaños, toppings, salsas, crepes con receta, adiciones dulces y saladas, y bebidas simples. A los productos de adición creados por la carga se les da existencia en la copia. Una segunda copia intacta para repetir la migración.
- [ ] Referencias antes de migrar: `/api/caja/resumen` y `/api/reportes/ventas-por-linea` de noviembre, `SUM(existencia)`, conteo y `SUM(monto)` de `ventas_contado`.
- [ ] Backend de prueba en el puerto 3999 con `AUTH_SECRET` local y frontend Vite en el 5174 (`C:\repos\.claude\launch.json`).

## 2. Tareas

### T-01: Migración: `items_pedido`, `origen`, `nombreLlamado` e `idItemPedido`

- **Cubre**: estructura de RF-10, P-12; RNF-03
- **Depende de**: —
- **Archivos**: `backend/sql/schema.sql`, `backend/src/db.js`
- **Pasos**: según design §3.2: tabla e índice en `schema.sql`, columnas nuevas en las definiciones de `ventas_contado` y `productos_vendidos`, y bloque idempotente de `ALTER` e índice en `db.js`.
- **Verificación**: doble arranque contra la copia y contra una base vacía; `PRAGMA table_info` muestra las columnas; las ventas existentes quedan con `origen = 'VENTAS'`; Caja y ventas por línea iguales a la referencia; `integrity_check` y `foreign_key_check` limpios.

### T-02: Validación y precio de un producto armado

- **Cubre**: RF-03, RF-04, RF-05, RF-06, RF-11; D-04; design §6.1, §6.2, §6.4
- **Depende de**: T-01
- **Archivos**: `backend/src/server.js`
- **Pasos**: funciones `resolverItemPedido(carta, entrada)` (valida contra la carta y devuelve el item normalizado con precios, detalle JSON y renglones a generar) y `resumenItemPedido(detalle, nota)`. Usan `construirCarta` de la 004 con `incluirAgotados=0`. Los errores se acumulan por índice del item para el 409 `CARTA_DESACTUALIZADA`, o se devuelven como 400 si la entrada es inválida.
- **Verificación**: casos probados vía T-03: selección por debajo del mínimo, por encima de lo incluido, opción ajena al grupo, opción agotada, repetida sin permiso, ingrediente fijo quitado, adición de otro producto, tamaño agotado y cantidad 0, cada uno con su error; un item válido devuelve el precio esperado.

### T-03: `POST /api/pedidos-guiados`

- **Cubre**: RF-09, RF-10, RF-12 (número); RNF-03, RNF-04; CA-09, CA-12 (backend); D-01, D-02, D-03, D-05, D-06, D-07
- **Depende de**: T-02
- **Archivos**: `backend/src/server.js`
- **Pasos**: en una sola transacción:
  1. validar todos los items (T-02);
  2. comprobar la existencia sumada por producto;
  3. insertar la venta con `origen = 'GUIADA'` y `nombreLlamado`, el usuario de la sesión y el cliente (Mostrador por defecto);
  4. insertar los `items_pedido`;
  5. insertar los renglones principal y de adición con `idItemPedido`, la `nota` y el snapshot de línea, y descontar existencias;
  6. insertar los pagos con `normalizarPagos` y `ajustarPagosAlMonto`;
  7. comprobar que `monto` = Σ renglones.
- **Verificación**:
  - Pedido de CA-09: 2 productos personalizados con dos medios de pago y otro sin pago. `estadoPago`, `pago` y `cambio` son iguales a los de una venta del mismo valor en `POST /api/ventas/contado`.
  - Renglones: tamaño + una fila por adición, con la descripción "Topping adicional · Kiwi".
  - Existencias: bajan el tamaño y las adiciones, no los ingredientes.
  - Existencia insuficiente sumada → 400.
  - Opción agotada después de cargar la carta → 409 `CARTA_DESACTUALIZADA` con el índice.

### T-04: Leer y editar un pedido guiado; bloqueo en Ventas

- **Cubre**: RF-10, P-10; D-08
- **Depende de**: T-03
- **Archivos**: `backend/src/server.js`
- **Pasos**: `GET /api/pedidos-guiados/:id` (reconstruye `ItemEntrada` desde `detalle`); `PUT /api/pedidos-guiados/:id` (devolver existencias, borrar renglones e items, recrear con la lógica de T-03 sin tocar pagos; 409 `REQUIERE_DEVOLUCION` si el total queda por debajo de lo pagado); 409 `VENTA_GUIADA` en `PUT /api/ventas/contado/:id` para ventas guiadas.
- **Verificación**:
  - Editar un pedido: quitar una adición y cambiar un tamaño. Existencias netas correctas, monto y estado recalculados, pagos intactos.
  - Bajar el total por debajo de lo pagado → 409 sin cambios.
  - `PUT /api/ventas/contado/:id` de una guiada → 409; de una normal → sigue funcionando.

### T-05: Detalle en Ventas y en cocina (backend)

- **Cubre**: RF-10; CA-10, CA-13 (backend)
- **Depende de**: T-03
- **Archivos**: `backend/src/server.js` (`GET /api/ventas/contado/:id`, `GET /api/pedidos-pendientes`)
- **Pasos**: agregar `origen`, `nombreLlamado` e `items` (una consulta por lista, no una por venta).
- **Verificación**:
  - El detalle de una venta guiada trae los items con resumen y nota; el de una venta normal, `items: []`.
  - `pedidos-pendientes` trae los items y el nombre de llamado.
  - Anular una venta guiada (`DELETE`) borra items y renglones y devuelve todas las existencias.

### T-06: Estado del pedido en el navegador (`pedidoGuiado.js`)

- **Cubre**: RF-03, RF-04, RF-06, RF-07, RF-08; RNF-06; D-09, D-10, D-11
- **Depende de**: T-02 (mismas reglas)
- **Archivos**: `frontend/src/pedido/pedidoGuiado.js`
- **Pasos**:
  1. Estado reactivo: carta, items del pedido, item en armado y paso actual.
  2. Acciones: iniciar producto (agregar directo si es simple), elegir tamaño, alternar opción, + / − de opción o adición, quitar ingrediente, ir a paso, siguiente, atrás, confirmar, editar, duplicar y quitar item.
  3. Validación por paso igual a §6.1 y avisos de excedente al cambiar de tamaño.
  4. Precio en vivo; resumen con la regla de §6.4.
  5. Respaldo en `sessionStorage` por compañía.
- **Verificación**: se prueba a través de la pantalla en T-07 a T-09. Además, en la consola del navegador, cambiar de 24 a 16 oz con 2 salsas marca el exceso sin borrar (CA-07).

### T-07: Pantalla Tomar pedido: menú y pasos

- **Cubre**: RF-01, RF-02, RF-03, RF-04, RF-05, RF-06, RF-07, RF-11; RNF-01, RNF-02; CA-01 a CA-07, CA-16
- **Depende de**: T-06
- **Archivos**: `frontend/src/views/TomaPedidoView.vue`, `frontend/src/components/pedido/MenuCategorias.vue`, `PasoProducto.vue`, `PasoVariante.vue`, `PasoSeleccion.vue`, `PasoReceta.vue`, `PasoAdiciones.vue`, `PasoConfirmar.vue`, `router.js`, `App.vue`
- **Pasos**: ruta y menú; tarjetas de categorías y productos; los pasos según §5.2, con indicador de paso, Atrás, avance automático donde aplica y salto desde Confirmar; botón Agotados (D-12) y "Actualizar menú"; estados de carga, vacío y error.
- **Verificación**:
  - Escenarios 1, 2, 3 y 5 de la spec en tablet (768 × 1024 y 1024 × 768) y en 360 px.
  - CA-03: 24 oz "Salsas 0 de 2", no pasa sin el mínimo ni deja una tercera; 16 oz límite 1.
  - CA-04: Kiwi agotado no aparece.
  - CA-05: el crepe solo muestra las saladas.
  - CA-06: el precio cambia al instante con la cantidad.
  - CA-16: Coca-Cola se agrega con un toque.

### T-08: Pedido en curso

- **Cubre**: RF-08; CA-08
- **Depende de**: T-07
- **Archivos**: `frontend/src/components/pedido/PedidoEnCurso.vue`, `TomaPedidoView.vue`
- **Pasos**: panel lateral en `md+` y barra inferior con hoja desplegable en `xs`/`sm`; por item: cantidad × nombre, tamaño, resumen, total y acciones editar, duplicar y quitar; total y botón Cobrar.
- **Verificación**: CA-08 con 3 productos: editar uno vuelve a sus pasos con lo elegido; duplicar y quitar recalculan el total; en 360 px el total se ve en la barra inferior y en tablet horizontal en el panel lateral.

### T-09: Cobro, registro y vuelta al inicio

- **Cubre**: RF-09, RF-12; CA-09, CA-14
- **Depende de**: T-03, T-08
- **Archivos**: `frontend/src/components/pedido/CobroPedido.vue`, `PedidoRegistrado.vue`, `TomaPedidoView.vue`
- **Pasos**:
  1. Resumen con detalle; cliente (Mostrador por defecto, con buscador); nombre de llamado.
  2. Pagos (varios medios, sin pago, cambio).
  3. Registrar con el botón deshabilitado mientras se envía. Manejo de 400 y de 409 `CARTA_DESACTUALIZADA`: recargar la carta, marcar el item y volver al pedido.
  4. Pantalla Registrado con el número y vuelta automática a los 4 s.
- **Verificación**:
  - CA-09 desde la pantalla: con dos medios de pago y sin pago, Caja de ese día sube exactamente el valor pagado.
  - CA-14: muestra el número y vuelve sola con el pedido vacío.
  - Doble toque en Registrar no crea dos ventas.

### T-10: Editar una venta guiada desde la pantalla guiada

- **Cubre**: RF-10, P-10; D-08
- **Depende de**: T-04, T-09
- **Archivos**: `TomaPedidoView.vue`, `pedidoGuiado.js`
- **Pasos**: con `?venta=ID`, cargar el pedido (`GET /api/pedidos-guiados/:id`), marcar lo que ya no es válido según la carta actual y guardar con `PUT`. El cobro muestra los pagos ya registrados (solo lectura) y el nuevo saldo; si responde 409 `REQUIERE_DEVOLUCION`, mostrar el mensaje y no salir.
- **Verificación**: abrir desde Ventas un pedido guiado, cambiar una adición y guardar; el detalle en Ventas y en cocina se actualiza.

### T-11: Ventas y pantalla de cocina muestran el detalle

- **Cubre**: RF-10, RF-11; CA-10, CA-13
- **Depende de**: T-05
- **Archivos**: `frontend/src/views/VentasView.vue`, `frontend/src/views/PantallaPedidosView.vue`
- **Pasos**: en Ventas, chip "Guiada" en la lista; en el detalle, los productos armados (nombre, tamaño, resumen y nota) arriba de los renglones; "Editar en toma guiada" en lugar de Editar para las guiadas. En cocina, items agrupados con resumen por líneas y el nombre de llamado junto al número.
- **Verificación**: CA-10 y CA-13: un pedido con tamaño, opciones, ingrediente quitado, adiciones y nota se ve completo y legible en el detalle de Ventas y en la pantalla de pedidos; una venta normal se ve igual que antes.

### T-12: Verificación integral con datos de producción

- **Cubre**: RNF-03, RNF-04, RNF-05; CA-11, CA-12, CA-15
- **Depende de**: T-01 a T-11
- **Pasos**:
  1. Registrar el pedido típico del objetivo (fresas de 16 oz con toppings y salsa + bebida, efectivo) en tablet, midiendo toques y tiempo.
  2. Comparar Caja, existencias, ventas por ítem y ventas por línea contra una venta equivalente hecha en Ventas.
  3. Cambiar el precio de una adición en Productos y comprobar que la venta conserva el suyo (CA-11).
  4. Anular la venta y comprobar que todo vuelve.
- **Verificación**: CA-15 (≤ 12 toques, < 30 s en tablet, sin scroll horizontal en 360 px); CA-11 y CA-12 con la evidencia de los números antes y después.

### T-13: Documentación

- **Depende de**: T-01 a T-12
- **Archivos**:
  - `sdd/data-model.md`: `items_pedido`, columnas nuevas, diagrama, enumeración `origen` e historial; la brecha de toma de pedido personalizada queda cerrada.
  - `CLAUDE.md`: `/api/pedidos-guiados`, origen `GUIADA` y el bloqueo de edición en Ventas.
  - `implementation.md` y el índice.
- **Verificación**: los documentos reflejan lo construido.

## 3. Verificación final

| Criterio | Cómo se verifica | Dispositivo / ancho |
|---|---|---|
| CA-01 | Abrir Tomar pedido: categorías y productos de la carta; Ventas igual que antes | tablet |
| CA-02 | Fresas con crema: tamaño → toppings → salsas → adiciones → confirmar, con indicador | tablet |
| CA-03 | 24 oz "Salsas 0 de 2", bloqueos; 16 oz límite 1 | tablet |
| CA-04 | Kiwi agotado no se ofrece | tablet |
| CA-05 | Crepe: solo adiciones saladas con precio; fresas: solo dulces | celular 360 px |
| CA-06 | 16 oz + adición de 3.000 × 2 = (precio 16 oz + 3.000) × 2, al instante | celular 360 px |
| CA-07 | 24 → 16 oz: toppings se conservan y se avisa la salsa sobrante | tablet |
| CA-08 | Editar, duplicar y quitar en el pedido en curso; barra inferior en celular y panel lateral en tablet | celular y tablet |
| CA-09 | Dos medios y sin pago: mismo estado de pago y efecto en Caja que en Ventas | escritorio |
| CA-10 | Detalle en Ventas y en cocina | escritorio y pantalla de pedidos |
| CA-11 | Cambiar el precio de una adición no altera la venta registrada | escritorio |
| CA-12 | Existencias, ventas por ítem, por línea y Caja como una venta normal; ingredientes sin cambios | escritorio |
| CA-13 | Nota libre visible en cocina y en el detalle | escritorio |
| CA-14 | Número de pedido y vuelta automática | tablet |
| CA-15 | Pedido típico en < 30 s y ≤ 12 toques en tablet; 360 px sin scroll horizontal | tablet y celular |
| CA-16 | Coca-Cola con un toque | tablet |

Además:

- [ ] Migración: doble arranque sin errores; las ventas existentes con `origen = 'VENTAS'`.
- [ ] Caja y reportes de noviembre (sin las ventas de prueba) iguales a la referencia.
- [ ] Sin errores en la consola del navegador ni en los logs del backend.
- [ ] `npm run build --prefix frontend` compila.

## 4. Despliegue

Según `deploy/GUIA-DESPLIEGUE.md` y lo acordado con el usuario:

1. Merge en `feat/danielvaldes` y fast-forward de `main` (sin PR); push.
2. Backup de producción a cargo del usuario, **obligatorio**: esta feature agrega columnas a `ventas_contado` y `productos_vendidos`.
3. `railway up --ci` desde `main` limpio; anotar el deployment anterior.
4. Verificación posterior: `/api/salud`, logs sin errores, `/toma-pedido` carga; el usuario entra y confirma que las ventas recientes y la Caja siguen iguales.

**Plan de reversa**: Redeploy del deployment anterior. El código anterior ignora las columnas y la tabla nuevas (los `INSERT` de ventas usan columnas explícitas y las columnas nuevas tienen valor por defecto), así que no hace falta restaurar datos. Las ventas guiadas registradas se verían como ventas normales, con el detalle en la `nota`.

## Historial

| Fecha | Cambio |
|---|---|
| 2026-11-28 | Borrador inicial |
| 2026-11-28 | Aprobado por el usuario |
