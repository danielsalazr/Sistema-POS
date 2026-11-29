# Modelo de datos

Fuente de verdad del esquema **vigente** en producción (SQLite, `/data/sublime-pos.sqlite` en Railway). El esquema efectivo es `backend/sql/schema.sql` **más** las migraciones de `backend/src/db.js`. Este documento refleja el resultado combinado.

> **Mantenimiento**: toda feature que cambie el esquema actualiza este archivo en su fase de implementación: tablas, columnas, diagrama y la sección **Historial de cambios**.

Última revisión: 2026-11-28 (feature 001), 36 tablas.

## Convenciones

| Tema | Regla |
|---|---|
| Nombres | Tablas en `snake_case` plural y en español. Columnas en `camelCase`. PK `id<Entidad>` `INTEGER PRIMARY KEY AUTOINCREMENT`. |
| Empresa | `idCompania INTEGER DEFAULT 1` en las tablas de negocio. Las consultas filtran por la empresa activa (header `x-compania-id`). |
| Fechas | `TEXT` `YYYY-MM-DD HH:MM:SS`, hora local de `America/Bogota`. |
| Dinero y cantidades | `REAL`, en COP. |
| Booleanos | `INTEGER` 0/1 (`activa`, `activo`). |
| Estados | `TEXT` con valores en MAYÚSCULAS (ver **Enumeraciones**). |
| Snapshots | Las tablas de detalle (`productos_vendidos`, `productos_comprados`, `productos_apartados`) copian descripción y precios del producto al momento de la operación. |
| FK | `PRAGMA foreign_keys = ON`. Casi todas son `ON DELETE CASCADE`, salvo `productos_comprados.idProducto` (`RESTRICT`). |

## Diagrama entidad-relación

```mermaid
erDiagram
    companias ||--o{ productos : idCompania
    companias ||--o{ clientes : idCompania
    companias ||--o{ proveedores : idCompania
    companias ||--o{ ventas_contado : idCompania
    companias ||--o{ compras : idCompania
    companias ||--o{ medios_pago : idCompania
    companias ||--|| empresa : idCompania
    companias ||--o{ lineas_producto : idCompania
    lineas_producto |o--o{ productos : "idLineaProducto (actual)"
    lineas_producto |o--o{ productos_vendidos : "idLineaProducto (snapshot)"
    companias ||--o{ centros_costo : idCompania
    companias ||--o{ tipos_gasto : idCompania
    centros_costo |o--o{ lineas_producto : idCentroCosto
    centros_costo |o--o{ productos_comprados : idCentroCosto
    tipos_gasto |o--o{ productos_comprados : idTipoGasto
    companias ||--o{ categorias_menu : idCompania
    categorias_menu ||--o{ productos_menu : idCategoriaMenu
    productos_menu ||--o{ variantes_producto_menu : idProductoMenu
    productos |o--o{ variantes_producto_menu : "idProducto (precio, existencia, línea)"
    productos |o--o{ opciones_menu : "idProducto (precio como adición)"
    grupos_opciones ||--o{ grupos_opciones_items : idGrupoOpciones
    opciones_menu ||--o{ grupos_opciones_items : idOpcion
    productos_menu ||--o{ productos_menu_grupos : idProductoMenu
    grupos_opciones ||--o{ productos_menu_grupos : idGrupoOpciones
    productos_menu_grupos ||--o{ productos_menu_grupo_variantes : "excepción por tamaño"
    productos_menu ||--o{ recetas_producto_menu : idProductoMenu
    opciones_menu ||--o{ recetas_producto_menu : idOpcion

    usuarios ||--o{ permisos_usuarios : idUsuario
    permisos ||--o{ permisos_usuarios : idPermiso

    clientes ||--o{ ventas_contado : idCliente
    usuarios ||--o{ ventas_contado : idUsuario
    ventas_contado ||--o{ productos_vendidos : idVenta
    productos ||..o{ productos_vendidos : "idProducto (sin FK)"
    ventas_contado ||--o{ pagos_ventas : idVenta
    ventas_contado ||--o{ items_pedido : idVenta
    items_pedido |o--o{ productos_vendidos : "idItemPedido (tamaño + adiciones)"
    medios_pago ||--o{ pagos_ventas : idMedioPago

    proveedores ||--o{ compras : idProveedor
    usuarios ||--o{ compras : idUsuario
    compras ||--o{ productos_comprados : idCompra
    productos |o--o{ productos_comprados : "idProducto (NULL = gasto libre)"

    personas_financieras ||--o{ prestamos_aportes : idPersonaFinanciera
    prestamos_aportes ||--o{ subsanaciones_prestamos_aportes : idMovimiento
    medios_pago |o--o{ subsanaciones_prestamos_aportes : idMedioPago

    clientes ||--o{ apartados : idCliente
    apartados ||--o{ productos_apartados : idApartado
    apartados ||--o{ abonos : idApartado
```

## Tablas por dominio

### Organización y acceso

**`companias`**: empresas (multi-tenant).

| Columna | Tipo | Notas |
|---|---|---|
| idCompania | INTEGER PK | 1 = "Dela Crepes" (semilla) |
| nombre | TEXT NN UNIQUE | |
| activa | INTEGER NN =1 | |

**`empresa`**: datos impresos en tickets, uno por compañía.

| Columna | Tipo | Notas |
|---|---|---|
| idEmpresa | INTEGER PK | |
| idCompania | INTEGER | |
| nombre, direccion, telefono, mensajePersonal | TEXT | |

**`usuarios`**

| Columna | Tipo | Notas |
|---|---|---|
| idUsuario | INTEGER PK | 1 = `admin` (semilla) |
| nombre | TEXT NN UNIQUE | Login |
| contrasena | TEXT NN | Hash `scrypt:<salt>:<hash>`. Las contraseñas en texto plano se cifran al arrancar |
| idCompania | INTEGER =1 | No se usa para restringir acceso |

**`permisos`** (`idPermiso` PK, `clave` UNIQUE, `descripcion`) y **`permisos_usuarios`** (`idUsuario`, `idPermiso`, UNIQUE en el par). Se devuelven en el login, pero **hoy no se aplican** ni en el backend ni en las rutas.

**`comun`**: configuración clave/valor.

| Columna | Tipo | Notas |
|---|---|---|
| clave | TEXT PK | Las claves por empresa llevan el sufijo `_<idCompania>`, p. ej. `IMPRESION_WIDTH_1` |
| valor | TEXT | |
| idCompania | INTEGER =1 | |

Claves conocidas: `IMPRESION_WIDTH_n`, `IMPRESION_TICKET_CLIENTE_n`, `IMPRESION_COMANDA_COCINA_n`, `PRESTAMOS_APORTES_DELETE_PASSWORD_HASH_n`, `AUTH_SECRET` (respaldo si no hay variable de entorno), marcadores de scripts como `IMPORT_MAY_2026_SALES_V1`, y claves heredadas sin uso (`NOMBRE_IMPRESORA`, `MODO_*`, `NUMERO_COPIAS_*`, `CREATED_BY`).

### Catálogo

**`productos`**

| Columna | Tipo | Notas |
|---|---|---|
| idProducto | INTEGER PK | |
| codigoBarras | TEXT UNIQUE | ⚠ UNIQUE **global**, aunque la app valida la disponibilidad por compañía |
| descripcion | TEXT NN | Nombre visible |
| precioCompra | REAL NN | Costo; se actualiza con las compras |
| precioVenta | REAL NN | |
| existencia | REAL NN | Inventario actual: la venta descuenta, la anulación y la compra suman |
| stock | REAL NN | Nivel de referencia de inventario mínimo |
| idCompania | INTEGER =1 | |
| idLineaProducto | INTEGER FK → `lineas_producto`, nullable | Línea **actual** del producto; NULL = "Sin línea" (feature 002) |

`DELETE /api/productos/:id` responde 409 `EN_MENU` si el producto está enlazado a un tamaño o a una opción del menú (feature 004, D-07).

**`lineas_producto`** (feature 002): agrupación comercial de productos para analizar las ventas por parte del negocio.

| Columna | Tipo | Notas |
|---|---|---|
| idLineaProducto | INTEGER PK | |
| idCompania | INTEGER NN | |
| nombre | TEXT NN | UNIQUE `(idCompania, nombre COLLATE NOCASE)` |
| activa | INTEGER NN =1 | Inactiva: no aparece en los selectores, sí en los reportes |
| fechaRegistro | TEXT | |

| idCentroCosto | INTEGER FK → `centros_costo`, nullable | Centro al que se suman las ventas de la línea en el resultado por centro (feature 003). No es snapshot. |

No se puede eliminar si tiene productos o renglones vendidos (409); solo se desactiva. No hay líneas sembradas: las crea el usuario.

**`clientes`**: `idCliente` PK (1 = "Mostrador", semilla), `nombreCompleto` NN, `numeroTelefono` NN, `nit` ='', `direccion` ='', `idCompania`.

**`proveedores`**: `idProveedor` PK, `nombre` NN, `numeroTelefono`, `correo`, `direccion`, `idCompania`.

**`medios_pago`**: `idMedioPago` PK, `idCompania`, `nombre` NN, `activo` NN =1. Semilla: Efectivo, Tarjeta, Transferencia (+ Nequi en compañías nuevas).

### Menú (feature 004)

Configuración de cómo se arma cada producto para la toma de pedido guiada (feature 001). Todas las tablas llevan `idCompania NOT NULL`. Ninguna guarda precios: los tamaños y las opciones cobrables se **enlazan con un producto existente** y toman de ahí precio, existencia y línea (design 004 D-01, D-12). No afectan ventas, caja ni reportes por sí solas.

**`categorias_menu`**: agrupación visual de la pantalla de pedido (Fresas, Crepes de sal, Bebidas…). Distinta de `lineas_producto`.

| Columna | Tipo | Notas |
|---|---|---|
| idCategoriaMenu | INTEGER PK | |
| nombre | TEXT NN | UNIQUE `(idCompania, nombre COLLATE NOCASE)` |
| color | TEXT NN ='#1976d2' | Hex `#rrggbb` |
| icono | TEXT NN | `mdi-*` |
| orden | INTEGER NN =0 | |
| activa | INTEGER NN =1 | No se puede eliminar con productos (409 `EN_USO`) |
| fechaRegistro | TEXT | |

**`productos_menu`**: lo que el vendedor toca ("Fresas con crema"). `idProductoMenu` PK, `idCategoriaMenu` NN FK (RESTRICT), `nombre` NN (UNIQUE por compañía sin distinguir mayúsculas), `descripcion` ='', `orden` =0, `activo` =1, `fechaRegistro`.

**`variantes_producto_menu`**: tamaños o variantes de un producto del menú.

| Columna | Tipo | Notas |
|---|---|---|
| idVariante | INTEGER PK | Se conserva al editar el producto (D-05) |
| idProductoMenu | INTEGER NN FK (CASCADE) | |
| idProducto | INTEGER FK → `productos` (RESTRICT), nullable | Precio, existencia y línea. NULL solo en copias sin enlazar: el producto queda "incompleto" y no se ofrece (D-09). UNIQUE `(idProductoMenu, idProducto)` |
| nombreCorto | TEXT NN ='' | "16 oz"; vacío si hay un solo tamaño |
| orden | INTEGER NN =0 | |
| agotado | INTEGER NN =0 | Agotado temporal (D-06) |

**`opciones_menu`**: catálogo reutilizable de ingredientes, toppings, salsas y adiciones.

| Columna | Tipo | Notas |
|---|---|---|
| idOpcion | INTEGER PK | |
| nombre | TEXT NN | UNIQUE `(idCompania, tipo, nombre COLLATE NOCASE)` |
| tipo | TEXT NN | `INGREDIENTE`, `TOPPING`, `SALSA`, `ADICION` (CHECK) |
| sabor | TEXT NN | `DULCE`, `SALADA` (CHECK) |
| idProducto | INTEGER FK → `productos` (RESTRICT), nullable | Obligatorio para `ADICION` (CHECK). En los otros tipos, opcional: si lo tiene, la opción también se puede cobrar como adición a ese precio (D-12) |
| activo | INTEGER NN =1 | |
| agotado | INTEGER NN =0 | Oculta la opción en todos los productos (D-06) |
| fechaRegistro | TEXT | |

**`grupos_opciones`**: `idGrupoOpciones` PK, `nombre` NN (UNIQUE por compañía), `tipo` NN (`SELECCION`: opciones incluidas sin costo; `ADICIONES`: extras cobrados), `activo` =1, `fechaRegistro`. **`grupos_opciones_items`**: PK `(idGrupoOpciones, idOpcion)`, `orden`. Un grupo `SELECCION` no admite opciones `ADICION`; un grupo `ADICIONES` solo admite opciones con producto (validado en la API).

**`productos_menu_grupos`**: grupos asignados a un producto con la regla general. `idProductoMenuGrupo` PK, `idProductoMenu` NN FK (CASCADE), `idGrupoOpciones` NN FK (RESTRICT), UNIQUE `(idProductoMenu, idGrupoOpciones)`, `orden`, `incluidas` (máximo = incluidas, D-02), `minimo` (0 ≤ mínimo ≤ incluidas), `permiteRepetir`. En grupos `ADICIONES` `incluidas = minimo = 0`.

**`productos_menu_grupo_variantes`**: excepción de la regla por tamaño (D-04). PK `(idProductoMenuGrupo, idVariante)`, `incluidas`, `minimo`. Solo se guarda si difiere de la general.

**`recetas_producto_menu`**: receta base. PK `(idProductoMenu, idOpcion)`, `removible` =1, `orden`. No admite opciones `ADICION`.

### Ventas

**`ventas_contado`**: cabecera de la venta o pedido.

| Columna | Tipo | Notas |
|---|---|---|
| idVenta | INTEGER PK | |
| monto | REAL NN | Total de la venta |
| pago | REAL NN =0 | Total pagado, suma de `pagos_ventas` |
| estadoPago | TEXT NN ='PAGADA' | Se deriva de `monto` contra `pago` |
| estadoPreparacion | TEXT NN ='PENDIENTE' | Pantalla de pedidos (cocina) |
| fecha | TEXT NN | Cuándo ocurrió la venta |
| fechaRegistro | TEXT | Cuándo se registró |
| fechaCumplido | TEXT | Cuándo cocina la marcó cumplida |
| idCliente | INTEGER NN FK | |
| idUsuario | INTEGER NN FK | |
| idCompania | INTEGER =1 | |
| origen | TEXT NN ='VENTAS' | `VENTAS` (pantalla de Ventas) o `GUIADA` (Tomar pedido, feature 001). Las guiadas no se editan con `PUT /api/ventas/contado/:id` (409 `VENTA_GUIADA`), sino en Tomar pedido |
| nombreLlamado | TEXT NN ='' | Nombre opcional para llamar al cliente; se ve en cocina (feature 001) |

**`productos_vendidos`**: líneas de la venta (snapshot). Sin PK propia.

| Columna | Tipo | Notas |
|---|---|---|
| idVenta | INTEGER NN FK | |
| idProducto | INTEGER NN | Sin FK a `productos` |
| codigoBarras, descripcion | TEXT | Copia del producto |
| precioCompra, precioVenta, precioVentaOriginal | REAL NN | `precioVenta` puede diferir del original (precio editado en la venta) |
| cantidadVendida | REAL NN | |
| nota | TEXT ='' | Texto libre por línea; hoy es el único lugar para personalizar el pedido |
| idLineaProducto | INTEGER FK → `lineas_producto`, nullable | **Snapshot** de la línea del producto al vender. Al editar la venta se conserva. NULL = sin clasificar: se completa la primera vez que el producto recibe línea (design 002 D-02) |
| idItemPedido | INTEGER FK → `items_pedido` (CASCADE), nullable | Producto armado al que pertenece el renglón (feature 001). NULL en ventas normales. Un producto armado genera un renglón por el tamaño (con el resumen en `nota`) y uno por cada adición (`descripcion` "Topping adicional · Kiwi" si el producto es compartido) |

**`items_pedido`** (feature 001): producto armado en Tomar pedido, con la copia de lo elegido.

| Columna | Tipo | Notas |
|---|---|---|
| idItemPedido | INTEGER PK | |
| idCompania | INTEGER NN | |
| idVenta | INTEGER NN FK → `ventas_contado` (CASCADE) | |
| orden | INTEGER NN =0 | |
| idProductoMenu, idVariante | INTEGER, sin FK | Copia de referencia al menú (puede dejar de existir) |
| nombre, variante | TEXT NN | Copia: "Fresas con crema", "24 oz" |
| cantidad | REAL NN | |
| precioUnitario, total | REAL NN | Tamaño + adiciones por unidad; total = precioUnitario × cantidad = suma de sus renglones |
| detalle | TEXT NN | JSON: selecciones por grupo, ingredientes quitados y adiciones con precio (design 001 §3.4) |
| resumen | TEXT NN ='' | Texto legible |
| nota | TEXT NN ='' | Nota libre del producto |

**`pagos_ventas`**: `idPagoVenta` PK, `idVenta` NN FK, `idMedioPago` NN FK, `monto` NN, `referencia`. Una venta tiene 0..n pagos.

### Compras

**`compras`**: `idCompra` PK, `monto` NN, `pago` NN =0, `fecha` NN, `fechaRegistro`, `idProveedor` NN FK, `idUsuario` NN FK, `idCompania`.

**`productos_comprados`**: ítems de la compra (snapshot). Reconstruida en la feature 003 para darle PK; `idProductoComprado` es igual al `rowid` anterior.

| Columna | Tipo | Notas |
|---|---|---|
| idProductoComprado | INTEGER PK AUTOINCREMENT | Permite clasificar o corregir un ítem concreto |
| idProducto | INTEGER FK, nullable | `NULL` = gasto o insumo de texto libre que no afecta inventario (hoy todos los ítems lo son) |
| idCompra | INTEGER NN FK | |
| codigoBarras, descripcion | TEXT | `descripcion` NN |
| precioCompra, precioVenta, cantidadComprada | REAL NN | Subtotal = `precioCompra × cantidadComprada`; la suma es igual a `compras.monto` |
| idCentroCosto | INTEGER FK → `centros_costo`, nullable | **Obligatorio en la API** al crear o editar (400 `ITEMS_SIN_CENTRO`). NULL = histórico "Sin asignar" |
| idTipoGasto | INTEGER FK → `tipos_gasto`, nullable | Opcional. NULL = "Sin tipo" |

**`centros_costo`** (feature 003): unidad del negocio a la que se carga un gasto. `idCentroCosto` PK, `idCompania` NN, `nombre` NN (UNIQUE por compañía sin distinguir mayúsculas), `activo` NN =1, `fechaRegistro`. No se puede eliminar si tiene ítems o líneas (409). Sin siembra.

**`tipos_gasto`** (feature 003): naturaleza del gasto (insumo, inversión, mano de obra…). Misma forma que `centros_costo` (`idTipoGasto`, `activo`). No se puede eliminar si tiene ítems (409). Sin siembra.

### Dinero fuera de ventas y compras

**`personas_financieras`**: `idPersonaFinanciera` PK, `nombre` NN, `relacion` NN, `numeroTelefono`, `notas`, `idCompania`.

**`prestamos_aportes`**: `idMovimiento` PK, `idPersonaFinanciera` NN FK, `tipo` NN, `monto` NN, `fecha` NN, `descripcion`, `idUsuario` NN FK, `idCompania`.

**`subsanaciones_prestamos_aportes`**: abonos sobre un movimiento. `idSubsanacion` PK, `idMovimiento` NN FK, `monto` NN, `fecha` NN, `idMedioPago` FK nullable, `referencia`, `descripcion`, `idUsuario` NN FK. El estado del movimiento (`PENDIENTE`/`PARCIAL`/`SUBSANADO`) se calcula, no se guarda.

**`ingresos`** / **`egresos`**: `id*` PK, `monto` NN, `descripcion` NN, `fecha` NN, `idUsuario` NN FK, `idCompania`. Tienen endpoints de creación y entran en caja, pero hoy no hay registros.

### Heredadas sin uso

**`apartados`**, **`productos_apartados`** y **`abonos`**: modelo de apartados del sistema original. No hay rutas ni datos. No se borran (principio 1).

## Enumeraciones

| Campo | Valores |
|---|---|
| `ventas_contado.estadoPago` | `PENDIENTE`, `PARCIAL`, `PAGADA` |
| `ventas_contado.estadoPreparacion` | `PENDIENTE`, `CUMPLIDO` |
| `ventas_contado.origen` | `VENTAS`, `GUIADA` |
| `prestamos_aportes.tipo` | `APORTE_AL_NEGOCIO`, `RETIRO_DEL_NEGOCIO`, `PRESTAMO_AL_NEGOCIO`, `PRESTAMO_DEL_NEGOCIO`, `DEVOLUCION_RECIBIDA`, `DEVOLUCION_PAGADA` |
| Estado de un préstamo/aporte (calculado) | `PENDIENTE`, `PARCIAL`, `SUBSANADO` |
| `personas_financieras.relacion` | `Dueno`, `Socio`, `Familiar`, `Empleado`, `Tercero`, `Inversionista` (lista del frontend) |

## Efectos en caja

`/api/caja/resumen` y `/api/caja/movimientos` combinan:

- Entradas: `pagos_ventas`, `ingresos`, `prestamos_aportes` de tipo `APORTE_AL_NEGOCIO`, `PRESTAMO_AL_NEGOCIO` y `DEVOLUCION_RECIBIDA`, y sus subsanaciones.
- Salidas: los pagos de `compras`, `egresos`, y los demás tipos de `prestamos_aportes`.

Cualquier tabla nueva que mueva dinero debe integrarse en ambos endpoints. La clasificación por centro y tipo (feature 003) **no** afecta la caja: es una dimensión de análisis sobre `productos_comprados`.

Reportes de análisis (no de caja): `GET /api/reportes/ventas-por-linea`, `GET /api/reportes/compras-por-centro` y `GET /api/reportes/resultado-por-centro` (ventas por snapshot de línea → centro actual de la línea; compras por centro; "Gastos sin línea asociada", "Ventas sin centro" y "Compras sin asignar" como partidas de conciliación).

## Brechas conocidas

- **Renglones vendidos sin producto**: 49 renglones de ventas importadas de mayo de 2026 tienen `idProducto = 0` y descripciones libres (938.000 COP). No se clasifican al asignar líneas a productos. `backend/scripts/clasificar-renglones-sin-producto.js` los clasifica por palabras clave; los mixtos quedan en "Sin línea" (feature 002).
- `productos.codigoBarras` tiene UNIQUE global, no por compañía.
- `productos_vendidos` no tiene PK ni FK a `productos`. La feature 001 agrupa sus renglones con `idItemPedido` en vez de agregarle PK.
- Los permisos existen en datos pero no se aplican.

## Historial de cambios

| Fecha | Feature | Cambio |
|---|---|---|
| 2026-11-22 | — | Documento inicial a partir de la base de producción. |
| 2026-11-24 | 002-lineas-de-producto | Nueva tabla `lineas_producto`; columnas `productos.idLineaProducto` y `productos_vendidos.idLineaProducto` (snapshot); índices `ix_productos_linea`, `ix_productos_vendidos_linea`. |
| 2026-11-24 | 003-centros-de-costo-en-compras | Nuevas tablas `centros_costo` y `tipos_gasto`; `productos_comprados` reconstruida con PK `idProductoComprado`, `idCentroCosto` e `idTipoGasto`; `lineas_producto.idCentroCosto`; índices `ix_productos_comprados_compra`, `_centro` y `_tipo`. |
| 2026-11-28 | 001-toma-de-pedido-guiada | Nueva tabla `items_pedido`; columnas `ventas_contado.origen` y `nombreLlamado`; `productos_vendidos.idItemPedido`; índices `ix_items_pedido_venta` y `ix_productos_vendidos_item`. |
| 2026-11-28 | 004-configuracion-de-productos-armables | 9 tablas nuevas del menú (`categorias_menu`, `productos_menu`, `variantes_producto_menu`, `opciones_menu`, `grupos_opciones`, `grupos_opciones_items`, `productos_menu_grupos`, `productos_menu_grupo_variantes`, `recetas_producto_menu`) con sus índices. Sin cambios en tablas existentes. `DELETE` de productos enlazados al menú responde 409. |
