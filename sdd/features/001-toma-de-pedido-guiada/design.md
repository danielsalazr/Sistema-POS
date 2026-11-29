---
feature: 001-toma-de-pedido-guiada
fase: design
estado: aprobado        # borrador | en-revision | aprobado
spec: ./spec.md         # debe estar aprobada
creado: 2026-11-28
aprobado: 2026-11-28
depende_de: 004-configuracion-de-productos-armables (terminada y desplegada)
---

# Design: Toma de pedido guiada

> Describe **CÓMO** se construye lo que pide `spec.md`, respetando `sdd/constitucion.md`. Antes de escribir, lee el código involucrado y `sdd/data-model.md`.

## 1. Resumen de la solución

- Una pantalla nueva **Tomar pedido** (`/toma-pedido`) que **no conoce ningún producto en particular**: todo lo que muestra (categorías, productos, tamaños, pasos, cantidades, adiciones, precios y agotados) sale de la configuración de la 004 vía `GET /api/menu/carta`. Si el administrador cambia el menú, la pantalla cambia sola.
- El pedido se arma en el navegador (respuesta inmediata, RNF-06) y se registra con **`POST /api/pedidos-guiados`**. El backend **recalcula y valida todo contra la configuración vigente**, sin confiar en los precios del cliente.
- La venta se guarda como hoy (`ventas_contado`, `productos_vendidos` y `pagos_ventas`): **un renglón por producto del tamaño elegido y un renglón por cada adición**. Así existencias, caja, ventas por ítem y ventas por línea funcionan sin cambios (RNF-03, RNF-04), y cada adición sale como fila propia en su línea (004 P-04).
- Una tabla nueva **`items_pedido`** agrupa esos renglones por producto armado y guarda la copia de lo elegido (tamaño, opciones, ingredientes quitados, adiciones con precio, nota) (RF-10, RNF-05).
- Ventas y la pantalla de cocina solo **muestran** el detalle; una venta guiada se edita en la pantalla guiada (P-10).

## 2. Decisiones

### D-01: Renglones de venta normales + `items_pedido` como agrupador

- **Opciones consideradas**: A) un solo renglón por producto armado con el precio total y el detalle en JSON; B) renglones normales por producto y por adición, más una tabla que los agrupa con la copia del detalle; C) solo renglones, con el detalle en `nota`.
- **Elegida**: B.
- **Por qué**: con A, las adiciones no descontarían su existencia ni contarían en su línea, y los reportes por ítem cambiarían. Con C no habría estructura para editar el pedido después, ni para mostrarlo agrupado en cocina. Con B, todo lo que ya funciona sigue igual porque la venta tiene los mismos renglones que tendría si se registrara a mano en Ventas, y además queda la estructura del pedido.
- **Consecuencias**: `productos_vendidos` gana `idItemPedido` (nullable, NULL en ventas normales). Un mismo producto puede aparecer en varios renglones de la misma venta (por ejemplo, "Topping adicional" en dos vasos distintos), cosa que la base ya permite.

### D-02: El detalle legible también va en `nota` del renglón principal

Además del detalle estructurado en `items_pedido`, el renglón principal guarda en `nota` el resumen legible ("24 oz · Toppings: kiwi, brownie · Salsas: mora, arequipe · Sin cebolla · + Nutella · Nota: poco hielo"). Así **cualquier pantalla o impresión que ya muestra `nota`** (detalle de Ventas, ticket y comanda cuando se reactive la impresión) muestra el detalle sin cambios. Las pantallas que se actualizan en esta feature (Ventas y cocina) usan la estructura de `items_pedido` para mostrarlo mejor.

### D-03: La descripción del renglón de una adición incluye la opción

El renglón de una adición guarda `descripcion = "<producto> · <opción>"` cuando el nombre de la opción difiere del producto: por ejemplo, "Topping adicional · Kiwi". Así se cumple lo de la 004 D-12, porque varias opciones pueden cobrarse con el mismo producto. Si el producto es propio de la adición (por ejemplo, el producto "Nutella"), la descripción es solo "Nutella". Los reportes agrupan por `idProducto` + `descripcion`, así que en ventas por línea aparece una fila por adición concreta.

### D-04: El servidor es la autoridad del precio y de las reglas

`POST /api/pedidos-guiados` recibe **solo identificadores y cantidades** (producto del menú, tamaño, opciones elegidas, ingredientes quitados, adiciones, cantidad y nota). El servidor:

1. relee la configuración de la compañía con la misma función que arma la carta (004 `construirCarta`);
2. valida cada producto armado contra ella (§6.1);
3. calcula precios desde `productos.precioVenta` (precio del tamaño + adiciones);
4. guarda las copias.

Si algo cambió desde que la tablet cargó la carta (un agotado, una opción desactivada, un precio), responde **409 `CARTA_DESACTUALIZADA`** con el detalle; la pantalla recarga la carta y marca el producto afectado para corregirlo. Nunca se registra con datos inconsistentes.

### D-05: Cobro igual que hoy, reutilizando las funciones existentes

Se reutilizan `normalizarPagos`, `ajustarPagosAlMonto` y `estadoPagoDesdeMontos`: varios medios de pago o ninguno, el excedente se devuelve como `cambio`, y el estado de pago se calcula igual que en Ventas (RF-09, CA-09). El usuario que registra es el de la sesión (`req.usuario`). El cliente es Mostrador por defecto (el mismo criterio que Ventas: `idCliente = 1` o el primero de la compañía).

### D-06: Existencias igual que hoy, sumando por producto

Se mantiene la regla actual: si la existencia del producto no alcanza, la venta se rechaza (400 con el nombre del producto). A diferencia del POST actual, la validación **suma las cantidades del mismo producto en todo el pedido** antes de comparar (dos vasos con "Topping adicional" piden 2), para no dejar existencias negativas. Ingredientes, toppings y salsas incluidos no descuentan nada (RNF-04); las adiciones descuentan la existencia de su producto, como cualquier venta.

> Aviso de configuración: los productos de adición creados por la carga inicial de la 004 nacen con existencia 0. Para venderlos hay que darles existencia en Productos, como se hace hoy con "Topping adicional". Se avisa en la pantalla de error y en el resumen final.

### D-07: Marca de origen y nombre de llamado en la venta

`ventas_contado` gana `origen` (`'VENTAS'` por defecto y `'GUIADA'` para esta pantalla) y `nombreLlamado` (P-12, opcional). El número de pedido es el `idVenta`, el mismo que ya usa cocina.

### D-08: Editar una venta guiada solo en la pantalla guiada (P-10)

- `PUT /api/ventas/contado/:id` responde **409 `VENTA_GUIADA`** si la venta es guiada. En Ventas, el botón Editar de esas ventas se reemplaza por **"Editar en toma guiada"**; ver, anular y registrar pagos siguen igual.
- `GET /api/pedidos-guiados/:id` devuelve los productos armados para reabrirlos en la pantalla guiada, y `PUT /api/pedidos-guiados/:id` los reemplaza: devuelve las existencias anteriores, borra los renglones e items, y vuelve a crear todo con la misma validación del POST, en una sola transacción.
- Los pagos ya registrados no se tocan. Si el total nuevo queda por debajo de lo pagado, responde **409 `REQUIERE_DEVOLUCION`** y no guarda nada (se ajustan los pagos primero en Ventas), igual que la edición actual.
- Si la configuración cambió desde que se registró el pedido (una opción ya no existe o está agotada), la pantalla carga lo que sigue siendo válido y marca lo que no, para que el vendedor decida (RF-07).

### D-09: Estado del pedido en el navegador, con respaldo local

- La lógica del flujo (pasos, reglas, validaciones y precio en vivo) vive en un módulo de estado `pedidoGuiado.js`, sin red entre pasos de un mismo producto. La carta se carga al entrar y se refresca al volver al inicio tras registrar, o con un botón "Actualizar menú".
- El pedido en curso se guarda en `sessionStorage` (por compañía), para no perderlo si la tablet recarga la página.

### D-10: Pasos derivados de la carta, no codificados

La secuencia de pasos de cada producto es exactamente `producto.pasos` de la carta (`VARIANTE`, una `SELECCION` por grupo, `RECETA` y `ADICIONES`), más un paso final **Confirmar** con la cantidad, la nota y el precio. Un producto `simple` se agrega con un toque (RF-03, CA-16). No hay ningún nombre de producto, grupo ni categoría en el código: todo viene de la configuración (spec 004, a pedido del usuario: "todo parametrizable").

### D-11: Cambiar el tamaño no borra en silencio (RF-07, CA-07)

Las selecciones se guardan por grupo. Si al cambiar de tamaño un grupo queda con más opciones de las incluidas, el paso se marca **"Sobra 1, quita una"**, no deja avanzar ni confirmar hasta corregirlo, y el pedido en curso lo muestra con un aviso. Las selecciones que siguen siendo válidas se conservan.

### D-12: Acceso rápido a Agotados

La pantalla guiada tiene un botón **Agotados** que abre el mismo panel de la 004 en un diálogo a pantalla completa. Al cerrarlo, la carta se recarga. Con esto se cumple el compromiso de la 004 (marcar un agotado desde la toma de pedido en pocos toques).

## 3. Modelo de datos

### 3.1 Cambios

| Tabla | Cambio | Detalle |
|---|---|---|
| `items_pedido` | Nueva | `idItemPedido` INTEGER PK, `idCompania` INTEGER NN, `idVenta` INTEGER NN FK → `ventas_contado` (CASCADE), `orden` INTEGER NN =0, `idProductoMenu` INTEGER (sin FK: es copia), `idVariante` INTEGER (sin FK), `nombre` TEXT NN (copia: "Fresas con crema"), `variante` TEXT NN ='' (copia: "24 oz"), `cantidad` REAL NN, `precioUnitario` REAL NN (tamaño + adiciones por unidad), `total` REAL NN, `detalle` TEXT NN (JSON, §3.4), `resumen` TEXT NN ='' (texto legible, D-02), `nota` TEXT NN ='' |
| `productos_vendidos` | Columna nueva | `idItemPedido INTEGER REFERENCES items_pedido (idItemPedido) ON DELETE CASCADE`, nullable. Índice `ix_productos_vendidos_item` |
| `ventas_contado` | Columnas nuevas | `origen TEXT NOT NULL DEFAULT 'VENTAS'` (`VENTAS` \| `GUIADA`); `nombreLlamado TEXT NOT NULL DEFAULT ''` |
| índices | Nuevos | `ix_items_pedido_venta (idVenta)`, `ix_productos_vendidos_item (idItemPedido)` |

### 3.2 Migración

- [ ] `backend/sql/schema.sql`: `CREATE TABLE IF NOT EXISTS items_pedido` y su índice; agregar las columnas nuevas a las definiciones de `productos_vendidos` y `ventas_contado`, para bases nuevas.
- [ ] `backend/src/db.js`: bloque idempotente que hace `ALTER TABLE … ADD COLUMN` para `ventas_contado.origen`, `ventas_contado.nombreLlamado` y `productos_vendidos.idItemPedido` si `PRAGMA table_info` no las muestra, y después crea `ix_productos_vendidos_item`. El índice va en `db.js` y no en `schema.sql`, para que no falle antes del `ALTER` (mismo patrón que la 002).
- [ ] Backfill: ninguno. Las ventas existentes quedan con `origen = 'VENTAS'`, `nombreLlamado = ''` e `idItemPedido = NULL`.
- [ ] Riesgo para los datos existentes: **bajo**. Solo se agregan columnas con valor por defecto y una tabla; no se reescribe ninguna tabla.

```sql
CREATE TABLE IF NOT EXISTS items_pedido (
  idItemPedido INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  idCompania INTEGER NOT NULL,
  idVenta INTEGER NOT NULL REFERENCES ventas_contado (idVenta) ON DELETE CASCADE,
  orden INTEGER NOT NULL DEFAULT 0,
  idProductoMenu INTEGER,
  idVariante INTEGER,
  nombre TEXT NOT NULL,
  variante TEXT NOT NULL DEFAULT '',
  cantidad REAL NOT NULL,
  precioUnitario REAL NOT NULL,
  total REAL NOT NULL,
  detalle TEXT NOT NULL,
  resumen TEXT NOT NULL DEFAULT '',
  nota TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS ix_items_pedido_venta ON items_pedido (idVenta);

-- db.js (solo si la columna no existe)
ALTER TABLE ventas_contado ADD COLUMN origen TEXT NOT NULL DEFAULT 'VENTAS';
ALTER TABLE ventas_contado ADD COLUMN nombreLlamado TEXT NOT NULL DEFAULT '';
ALTER TABLE productos_vendidos ADD COLUMN idItemPedido INTEGER REFERENCES items_pedido (idItemPedido) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS ix_productos_vendidos_item ON productos_vendidos (idItemPedido);
```

### 3.3 Diagrama

```mermaid
erDiagram
    ventas_contado ||--o{ items_pedido : idVenta
    ventas_contado ||--o{ productos_vendidos : idVenta
    items_pedido |o--o{ productos_vendidos : "idItemPedido (tamaño + adiciones)"
    ventas_contado ||--o{ pagos_ventas : idVenta
```

### 3.4 `items_pedido.detalle` (JSON, copia al registrar)

```json
{
  "idProductoMenu": 1, "idVariante": 4, "producto": "Fresas con crema", "variante": "24 oz",
  "idProducto": 24, "precioVariante": 20000,
  "selecciones": [
    { "idGrupoOpciones": 2, "grupo": "Toppings estandar", "opciones": [{ "idOpcion": 4, "nombre": "Kiwi", "cantidad": 1 }] },
    { "idGrupoOpciones": 1, "grupo": "Salsas", "opciones": [{ "idOpcion": 1, "nombre": "Mora", "cantidad": 1 }, { "idOpcion": 2, "nombre": "Arequipe", "cantidad": 1 }] }
  ],
  "sinIngredientes": [{ "idOpcion": 12, "nombre": "Cebolla" }],
  "adiciones": [{ "idOpcion": 60, "nombre": "Nutella", "idProducto": 32, "descripcion": "Nutella", "precio": 3000, "cantidad": 1 }]
}
```

Las cantidades de `adiciones` son **por unidad** del producto armado. El renglón de la adición en `productos_vendidos` lleva `cantidadVendida = cantidad × item.cantidad`.

## 4. API

Todas detrás de autenticación, filtradas por `companiaId(req)`; escrituras en una sola `db.transaction`; 401 solo para sesión inválida.

| Método | Ruta | Request | Response | Errores |
|---|---|---|---|---|
| POST | `/api/pedidos-guiados` | `{ idCliente?, nombreLlamado?, fecha?, items: [ItemEntrada], pagos: [{ idMedioPago, monto, referencia? }] }` | 201 `{ idVenta, monto, pago, estadoPago, cambio, items: [...] }` | 400 validación o existencia; 409 `CARTA_DESACTUALIZADA { problemas: [{ indice, mensaje }] }` |
| GET | `/api/pedidos-guiados/:id` | — | `{ idVenta, idCliente, cliente, nombreLlamado, monto, pago, estadoPago, items: [ItemEntrada + resumen, nombre, variante, precioUnitario, total] }` | 404; 409 si la venta no es guiada |
| PUT | `/api/pedidos-guiados/:id` | `{ idCliente?, nombreLlamado?, items }` (los pagos no cambian) | `{ idVenta, monto, pago, estadoPago, items }` | 404; 400; 409 `CARTA_DESACTUALIZADA`; 409 `REQUIERE_DEVOLUCION { pagoActual, nuevoTotal }` |
| PUT | `/api/ventas/contado/:id` | (sin cambios) | (sin cambios) | **nuevo** 409 `VENTA_GUIADA` si `origen = 'GUIADA'` |
| GET | `/api/ventas/contado/:id` | (sin cambios) | agrega `origen`, `nombreLlamado` e `items: [{ idItemPedido, nombre, variante, cantidad, total, resumen, nota }]` | — |
| GET | `/api/ventas/contado` | (sin cambios) | cada venta trae `origen` y `nombreLlamado` (por `v.*`) | — |
| GET | `/api/pedidos-pendientes` | (sin cambios) | cada pedido agrega `nombreLlamado`, `origen` e `items` como arriba | — |

`ItemEntrada`:

```json
{
  "idProductoMenu": 1, "idVariante": 4, "cantidad": 2, "nota": "",
  "selecciones": [{ "idGrupoOpciones": 1, "opciones": [1, 2] }],
  "sinIngredientes": [12],
  "adiciones": [{ "idOpcion": 60, "cantidad": 1 }]
}
```

En `selecciones.opciones` un mismo `idOpcion` puede repetirse si el grupo permite repetir.

## 5. Interfaz

### 5.1 Pantallas y navegación

| Elemento | Cambio |
|---|---|
| `frontend/src/views/TomaPedidoView.vue` | Nueva. Orquesta menú, pasos, pedido en curso, cobro y confirmación. `?venta=ID` abre una venta guiada para editarla |
| `frontend/src/pedido/pedidoGuiado.js` | Nuevo. Estado y reglas del pedido (D-09, D-10, D-11): items, armado del producto actual, pasos, validación por paso, precio en vivo, respaldo en `sessionStorage` |
| `frontend/src/components/pedido/` | Nuevos: `MenuCategorias.vue` (tarjetas de categorías y productos), `PasoProducto.vue` (encabezado con indicador de paso y botones Atrás/Siguiente), `PasoVariante.vue`, `PasoSeleccion.vue`, `PasoReceta.vue`, `PasoAdiciones.vue`, `PasoConfirmar.vue`, `PedidoEnCurso.vue` (panel lateral o barra inferior), `CobroPedido.vue` (resumen, cliente, nombre de llamado, pagos), `PedidoRegistrado.vue` (número y vuelta automática) |
| `router.js` / `App.vue` | Ruta `/toma-pedido` e ítem **Tomar pedido** (`mdi-gesture-tap-button`) arriba de *Ventas* |
| `VentasView.vue` | Chip "Guiada" en la lista; detalle con los productos armados (nombre, tamaño, resumen, nota); para ventas guiadas, "Editar en toma guiada" (navega a `/toma-pedido?venta=ID`) en lugar de Editar |
| `PantallaPedidosView.vue` | Si el pedido trae `items`, se muestran agrupados (`2 × Fresas con crema 24 oz`, una línea por grupo, "Sin …" y "+ adiciones"), con el nombre de llamado junto al número. Si no, se muestra como hoy |
| `components/menu/AgotadosPanel.vue` | Reutilizado en un diálogo desde la toma de pedido (D-12) |

### 5.2 Flujo y bocetos

Estados de la pantalla: **Menú** → **Armando producto (pasos)** → (de vuelta al Menú) … → **Cobro** → **Registrado** → Menú vacío.

**Menú — tablet horizontal (≥ 960 px)**: el pedido en curso queda fijo a la derecha.

```
┌───────────────────────────────────────────┬──────────────────────┐
│ Tomar pedido      [Agotados] [⟳]          │ Pedido               │
│ ┌────────┐ ┌────────┐ ┌────────┐          │ 1 Fresas 24 oz  23.000│
│ │ 🍓     │ │ 🧁     │ │ 🌯     │          │   Kiwi, Brownie ·     │
│ │ Fresas │ │Crepes d│ │Burritos│          │   Mora, Arequipe      │
│ └────────┘ └────────┘ └────────┘          │   + Nutella  [✎][⧉][🗑]│
│ ┌────────┐ ┌────────┐                     │ 1 Coca-Cola      4.000│
│ │ 🥤     │ │ …      │                     │──────────────────────│
│ │Bebidas │ │        │                     │ Total        $27.000 │
│ └────────┘ └────────┘                     │ [   Cobrar   ]       │
└───────────────────────────────────────────┴──────────────────────┘
```

Al tocar una categoría, las tarjetas pasan a sus productos (nombre, "desde $…", color de la categoría) con un botón ← Categorías.

**Paso de un producto — celular 360 px** (una decisión por pantalla):

```
┌──────────────────────────────┐
│ ←  Fresas con crema · 24 oz  │
│ ●●●○○  Paso 3 de 5           │
│ Salsas · 1 de 2              │
│ ┌──────────┐ ┌──────────┐    │  tarjetas de 64 px, toque = elegir
│ │ ✓ Mora   │ │ Arequipe │    │  o quitar; las agotadas no aparecen
│ └──────────┘ └──────────┘    │
│ ┌──────────┐                 │
│ │Chocolate │                 │
│ └──────────┘                 │
│                              │
│ $23.000          [Siguiente] │  deshabilitado hasta el mínimo
├──────────────────────────────┤
│ Pedido (2) · $27.000      ▲  │  barra inferior: abre el pedido
└──────────────────────────────┘
```

- **Tamaño**: tarjetas con nombre corto y precio; tocar una avanza sola.
- **Selección**: el contador "N de M"; si `minimo = incluidas = 1`, tocar avanza solo; si el grupo permite repetir, cada tarjeta tiene − / +; con más de las incluidas no deja elegir más y muestra "Para más, agrégalo como adición".
- **Receta**: los ingredientes como tarjetas marcadas; tocar uno removible lo tacha ("Sin cebolla"); los fijos muestran un candado.
- **Adiciones**: pestañas por grupo (dulces o saladas, según lo configurado), cada adición con su precio y − / +.
- **Confirmar**: resumen del producto, cantidad con − / + (RF-06), nota opcional (RF-11), precio total, y **Agregar al pedido**.
- **Atrás** en el encabezado vuelve al paso anterior sin perder lo elegido. En el paso Confirmar, tocar una línea del resumen salta a ese paso (RF-07).

**Cobro** (pantalla completa en celular, diálogo de 720 px en tablet): lista del pedido con detalle y total; cliente (Mostrador, cambiable con buscador); nombre de llamado; pagos como en Ventas (medio y monto, "Agregar medio", "Sin pago"), con el cambio calculado; botón **Registrar pedido**.

**Registrado**: número de pedido grande y nombre de llamado; a los 4 s (o al tocar "Nuevo pedido") vuelve al Menú vacío (RF-12).

### 5.3 Touch y responsive

- Tarjetas de 64 px o más de alto, botones de 48 px o más, separación de 8 px o más; nada depende del hover ni del teclado (salvo la nota y el nombre de llamado).
- `xs`/`sm` (< 960 px): una columna, pedido en curso como barra inferior fija con total y contador, que abre una hoja inferior con la lista. `md+`: panel lateral fijo de 360 px.
- Cuadrículas con `repeat(auto-fill, minmax(150px, 1fr))` para no tener scroll horizontal desde 360 px.
- Transición corta entre pasos (deslizamiento de 150 ms) e indicador de puntos del paso actual (RNF-02).
- Estados: *cargando la carta* (skeleton de tarjetas); *menú vacío* ("Aún no hay productos en el menú. Configúralo en Menú", con un enlace); *error de red* (`v-alert` con Reintentar); *carta desactualizada* (aviso, recarga y marca del producto afectado).

## 6. Reglas de negocio y cálculos

### 6.1 Validación de un producto armado (servidor y navegador)

1. El producto del menú existe en la carta vigente (activo, completo y con su categoría activa).
2. Si tiene varios tamaños, `idVariante` es uno de ellos y no está agotado. Si tiene uno solo, se usa ese.
3. Por cada paso `SELECCION` del producto: la cantidad elegida cumple `minimo ≤ n ≤ incluidas` según la regla efectiva del tamaño elegido; cada opción pertenece al grupo y no está agotada; las repetidas solo si `permiteRepetir`. Las selecciones de grupos que el producto no tiene se rechazan.
4. `sinIngredientes`: solo ingredientes de la receta marcados como removibles.
5. `adiciones`: opciones de los grupos `ADICIONES` del producto, no agotadas, con cantidad entera ≥ 1.
6. `cantidad` entera ≥ 1. `nota` de hasta 200 caracteres.

### 6.2 Precio

- `precioUnitario = precio del tamaño (productos.precioVenta) + Σ (precio de la adición × cantidad por unidad)`.
- `total = precioUnitario × cantidad`. `monto` de la venta = Σ totales = Σ (`precioVenta × cantidadVendida`) de sus renglones (se verifica al guardar).
- Las opciones incluidas y los ingredientes quitados no cambian el precio.

### 6.3 Renglones generados por producto armado

| Renglón | `idProducto` | `descripcion` | `precioVenta` | `cantidadVendida` | `nota` |
|---|---|---|---|---|---|
| Principal | el del tamaño | la del producto | precio del tamaño | `cantidad` | resumen legible + nota (D-02) |
| Adición (uno por adición) | el de la opción | D-03 | precio de la adición | `cantidad adición × cantidad` | '' |

Todos llevan `idItemPedido` y el snapshot de línea (`idLineaProducto` del producto) igual que hoy. Precio de compra y precio original, como en el POST actual.

### 6.4 Resumen legible

`[variante] · [grupo]: op1, op2 (×2 si se repite) · Sin a, b · + adición (×n) · Nota: …`, omitiendo las partes vacías. Lo arma una sola función del backend (`resumenItemPedido`), y el navegador usa la misma regla para la vista previa.

## 7. Impacto en caja, inventario y reportes

| Área | Impacto | Cambio necesario |
|---|---|---|
| `/api/caja/resumen` | Igual que una venta normal: los pagos van a `pagos_ventas` | Ninguno |
| `/api/caja/movimientos` | Igual | Ninguno |
| Inventario (`existencia`) | Descuenta el producto del tamaño y el de cada adición; ingredientes y opciones incluidas no descuentan (RNF-04). Anular devuelve igual que hoy | Validación sumada por producto (D-06) |
| Ventas por ítem | Cada renglón cuenta como hoy; las adiciones aparecen con su descripción (D-03) | Ninguno |
| Ventas por línea y resultado por centro | Por snapshot de línea de cada renglón: el tamaño en su línea y cada adición en la suya, como una fila | Ninguno |
| Pantalla de pedidos | Muestra los productos armados agrupados y el nombre de llamado | §5.1 |
| Anular venta (`DELETE`) | Devuelve existencias de todos los renglones; `items_pedido` se borra en cascada | Ninguno (verificar la cascada en el plan) |

## 8. Seguridad y permisos

Rutas detrás del middleware de autenticación; cualquier usuario puede tomar pedidos (como hoy en Ventas). `idUsuario` se toma de la sesión, no del cuerpo de la petición. Todas las referencias se validan contra la compañía activa.

## 9. Compatibilidad

- Ventas existentes: `origen = 'VENTAS'`, sin items; todas las pantallas funcionan igual.
- La pantalla de Ventas sigue registrando y editando ventas normales exactamente como antes; solo cambia para las ventas guiadas (ver detalle, editar en la pantalla guiada).
- Las respuestas existentes solo ganan campos.
- Ticket y comanda (impresión deshabilitada en la nube): si se reactivan, muestran el detalle por la `nota` del renglón principal (D-02), sin cambios.

## 10. Riesgos y mitigaciones

| Riesgo | Probabilidad / impacto | Mitigación |
|---|---|---|
| La tablet tiene una carta vieja y vende algo agotado o con precio viejo | Media / medio | D-04: el servidor revalida y responde 409 `CARTA_DESACTUALIZADA`; la pantalla recarga y muestra qué cambió; el precio que se cobra es siempre el del servidor |
| Productos de adición con existencia 0 impiden vender | Alta al inicio / medio | Mensaje claro con el nombre del producto; aviso en el resumen final de la carga inicial (D-06); verificación en el plan |
| `ALTER TABLE` sobre `ventas_contado` y `productos_vendidos` | Baja / alto | Solo `ADD COLUMN` con valor por defecto; prueba con copia de producción y doble arranque; comparación de Caja y reportes antes y después |
| La cascada al anular deja renglones o items huérfanos | Baja / medio | FK en cascada desde `ventas_contado` en ambas tablas; prueba específica en el plan |
| Editar una venta guiada con pagos | Media / medio | D-08: no toca pagos; si el total baja de lo pagado, 409 y no guarda |
| El flujo resulta lento en una tablet de gama media | Baja / medio | Sin red entre pasos; carta cargada una vez; medir CA-15 con la tablet real |
| Doble toque en "Registrar" crea dos ventas | Media / medio | Botón deshabilitado mientras registra; el estado pasa a "Registrando" antes de la petición |

## 11. Trazabilidad

| Requisito / criterio | Dónde se resuelve |
|---|---|
| RF-01, CA-01 | §5.1 vista y ruta nuevas; Ventas sin cambios para ventas normales (§9) |
| RF-02, CA-01 | §5.2 Menú, carta 004 |
| RF-03, CA-02, CA-16 | D-10, §5.2 pasos |
| RF-04, CA-03, CA-04 | §6.1 (3), §5.2 Selección; agotados no ofrecidos (carta) |
| RF-05, CA-05 | §5.2 Adiciones (grupos del producto) |
| RF-06, CA-06 | §6.2, §5.2 Confirmar (precio en vivo y cantidad) |
| RF-07, CA-07 | D-11, §5.2 (Atrás y saltar desde Confirmar) |
| RF-08, CA-08 | §5.1 `PedidoEnCurso`, §5.3 |
| RF-09, CA-09 | D-05, §5.2 Cobro, §7 |
| RF-10, CA-10, CA-11 | D-01, D-02, D-03, D-08, §3, §5.1 Ventas y cocina |
| RF-11, CA-13 | §6.1 (6), nota en `items_pedido` y en la `nota` del renglón |
| RF-12, CA-14 | §5.2 Registrado |
| RNF-01, RNF-02, CA-15 | §5.3 |
| RNF-03, RNF-04, CA-12 | D-01, D-06, §6.3, §7 |
| RNF-05, CA-11 | §3.4 copia en `items_pedido` y descripciones en los renglones |
| RNF-06 | D-09 |
| RNF-07 | Filtro por compañía y carta por compañía |
| P-12 | D-07 `nombreLlamado` |

## Historial

| Fecha | Cambio |
|---|---|
| 2026-11-28 | Borrador inicial |
| 2026-11-28 | Aprobado por el usuario |
| 2026-11-28 | Implementación: los componentes de pasos se unieron en `ArmadoProducto.vue`; la fecha del pedido guarda la hora como Ventas; la transición entre pasos no bloquea; con cambio por entregar, la confirmación espera a "Nuevo pedido". Detalle en `implementation.md` §2. |
