---
feature: 004-configuracion-de-productos-armables
fase: design
estado: aprobado        # borrador | en-revision | aprobado
spec: ./spec.md         # debe estar aprobada
creado: 2026-11-28
aprobado: 2026-11-28
---

# Design: Configuración de productos armables (menú y ensambles)

> Describe **CÓMO** se construye lo que pide `spec.md`, respetando `sdd/constitucion.md`. Antes de escribir, lee el código involucrado y `sdd/data-model.md`.

## 1. Resumen de la solución

- Se agregan **9 tablas nuevas** por compañía: categorías de menú, productos del menú, sus variantes (tamaños), catálogo de opciones, grupos de opciones con sus opciones, la asignación de grupos a cada producto con sus reglas, las reglas por tamaño y la receta base.
- La configuración **no duplica** precios, existencias ni líneas: cada variante y cada adición se **enlaza con un producto existente** de `productos`, del que se toman el precio, la existencia y la línea (spec P-01, P-04). Ninguna tabla existente cambia de forma.
- Backend: rutas bajo `/api/menu/*` en `server.js`, reutilizando `registrarCatalogo` para categorías, opciones y grupos, y una ruta `GET /api/menu/carta` que entrega el menú ya resuelto (la usarán la vista previa de esta feature y la toma de pedido de la 001).
- Frontend: una vista nueva **Menú** (`/menu`) con pestañas *Productos*, *Opciones*, *Grupos*, *Categorías* y *Agotados*, y un editor de producto a pantalla completa.
- Carga inicial: un script `backend/scripts/cargar-menu-inicial.js` que lee un JSON preparado a partir de la lista del usuario (P-06).

## 2. Decisiones

### D-01: Las variantes y las adiciones se enlazan con productos existentes

- **Opciones consideradas**: A) la variante guarda su propio precio y la venta crea un renglón "virtual"; B) cada variante apunta a un `productos.idProducto` y toma de ahí precio, existencia y línea; C) unificar los tamaños en un solo producto con existencia compartida.
- **Elegida**: B.
- **Por qué**: hoy cada tamaño ya es un producto ("Fresas con crema 12 oz", "16oz", "24 Oz", "7onzas"), con su existencia y su línea. Con B, para el vendedor es un solo producto con variaciones (P-01), pero al vender (001) cada tamaño sigue descontando su existencia y contando en su línea igual que hoy (RNF-03). Lo mismo con las adiciones: cada una es un producto de la línea Adiciones, así que ventas por línea muestra una fila por adición sin tocar el reporte (P-04). C obligaría a migrar existencias y reportes históricos.
- **Consecuencias**: el precio se edita en un solo lugar (Productos). Un producto enlazado no se puede eliminar mientras esté en el menú (D-07). Para cada adición nueva (Nutella, Tocineta…) hay que crear su producto; la carga inicial lo hace (§6.5).

### D-02: Las opciones incluidas no tienen precio; el máximo es igual a lo incluido

- **Opciones consideradas**: A) cada grupo con incluidas, mínimo y máximo independientes, cobrando el excedente; B) máximo = incluidas, y todo extra se pide como adición.
- **Elegida**: B, por la respuesta a P-02 ("toda adición se cobra aparte con su propio precio").
- **Por qué**: evita dos formas de cobrar lo mismo. Si el cliente quiere una segunda salsa en un vaso de 16 oz, se agrega la adición "Salsa adicional" (o la adición concreta) con su precio.
- **Consecuencias**: la regla de un grupo guarda solo `incluidas` y `minimo`. La UI muestra "Incluye 2 · mínimo 1 · máximo 2" (CA-04). Si más adelante se quisiera cobrar el excedente dentro del grupo, se agrega una columna `maximo` sin romper nada.

### D-03: Dos clases de grupos: de selección y de adiciones

- `grupos_opciones.tipo`: `SELECCION` (toppings estándar, toppings premium, salsas, proteína…: opciones sin precio, con cantidad incluida) o `ADICIONES` (adiciones dulces, adiciones saladas: opciones con precio, sin límite, cada una con cantidad).
- Un grupo `SELECCION` solo admite opciones de tipo `INGREDIENTE`, `TOPPING` o `SALSA`. Un grupo `ADICIONES` admite **cualquier opción que tenga producto enlazado** (D-12): adiciones puras (Nutella, Tocineta) y también toppings, salsas o ingredientes que se cobran como extra.
- Las adiciones permitidas de un producto (RF-07) son simplemente los grupos `ADICIONES` asignados a él. "Solo dulces, solo saladas, ambas o ninguna" = asignar uno, el otro, ambos o ninguno.
- Estándar y premium son grupos separados con su propia cantidad (P-03).

### D-04: Reglas por defecto en la asignación y excepciones por tamaño

- **Opciones consideradas**: A) una fila de regla por cada (grupo asignado × tamaño); B) la regla por defecto en la asignación del grupo al producto y una tabla de excepciones por tamaño.
- **Elegida**: B.
- **Por qué**: el caso real es "1 salsa en todos salvo 24 oz, que lleva 2" (escenario 1). Con B se guarda una regla y una excepción; agregar un tamaño nuevo hereda la regla por defecto sin configurar nada.
- **Consecuencias**: la regla efectiva de un grupo para un tamaño es la excepción si existe, si no la regla por defecto. La calcula una sola función (`reglaEfectiva`) que usan la carta y la vista previa.

### D-05: Reemplazo completo de la configuración al guardar un producto del menú

- `PUT /api/menu/productos/:id` recibe el árbol completo (datos, variantes, grupos con excepciones y receta) y lo guarda en una transacción.
- Las **variantes** se actualizan por `idVariante` (se conservan los IDs: la 001 los puede usar para reabrir un producto del pedido); las que no vienen se borran y las que no traen ID se crean.
- Los **grupos asignados**, sus excepciones y la receta se borran y se reinsertan.
- **Por qué**: el editor trabaja sobre el producto completo y la escritura es pequeña (decenas de filas). Evita una API de muchas rutas pequeñas y estados intermedios inconsistentes.

### D-06: Agotado separado de activo

- `activo` (opciones) o `activa` (categorías) = existe en el menú; lo cambia la administración. `agotado` = no se ofrece por ahora; lo cambia quien toma pedidos durante el turno (RF-08).
- `agotado` existe en `opciones_menu` y en `variantes_producto_menu`. Marcar agotada una opción la oculta en **todos** los productos que la usan (CA-07), porque la regla se evalúa en la carta, no se copia en cada producto.
- Marcar y desmarcar no borra nada de la configuración.

### D-07: Productos enlazados protegidos contra eliminación

- `DELETE /api/productos/:id` hoy borra físicamente. Se agrega una comprobación: si el producto está enlazado a una variante o a una opción del menú, responde **409** `EN_MENU` con los nombres de dónde se usa, y la UI de Productos lo muestra.
- Las FK de las tablas nuevas hacia `productos` son `ON DELETE RESTRICT` como red de seguridad.
- Es el único cambio sobre una ruta existente. No cambia nada cuando el producto no está en el menú.

### D-08: `registrarCatalogo` se extiende sin cambiar su comportamiento actual

Para reutilizarlo en categorías, opciones y grupos se agregan dos parámetros opcionales:

- `ordenarPor` (SQL, por defecto `t.nombre COLLATE NOCASE`): las categorías se ordenan por `t.orden, t.nombre`.
- `columnasCalculadas` (`[{ campo, sql }]`): columnas de solo lectura que **no** cuentan como uso para el 409 (por ejemplo, el precio de una adición desde su producto).

Líneas, centros y tipos de gasto no pasan estos parámetros, así que funcionan igual.

### D-09: Copiar un producto del menú deja los tamaños sin enlazar

- `POST /api/menu/productos/:id/copiar` crea un producto nuevo con los mismos grupos, reglas, excepciones, receta y adiciones (CA-08), y variantes con el **mismo nombre corto pero sin producto enlazado** (`idProducto` NULL), porque "Fresas con helado 16 oz" es otro producto con otro precio y otra existencia.
- Un producto del menú con alguna variante sin enlazar aparece como **"Incompleto"** en la lista y la carta no lo ofrece (la 001 no lo muestra) hasta que se enlacen todas.

### D-10: La carta resuelta la calcula el backend

- `GET /api/menu/carta` devuelve en una sola respuesta las categorías activas con sus productos completos, cada variante con su precio actual, y los pasos con sus reglas efectivas y solo las opciones activas y no agotadas.
- **Por qué**: la 001 necesita respuesta inmediata entre pasos (001 RNF-06): se carga una vez al abrir la pantalla y se recorre en memoria. La vista previa de esta feature (RF-10) usa la misma respuesta, así que muestra exactamente lo que verá el vendedor.

### D-12: Toppings, salsas e ingredientes que también son adiciones

- **Opciones consideradas**: A) duplicar la opción ("Kiwi" topping y "Kiwi" adición); B) una sola opción con un producto enlazado **opcional** que la habilita como adición.
- **Elegida**: B (ajuste pedido por el usuario al aprobar el plan).
- **Regla**: `opciones_menu.idProducto` es obligatorio para el tipo `ADICION` y opcional para los demás. Si un topping, salsa o ingrediente tiene producto, se puede incluir en grupos `ADICIONES` y se cobra al precio de ese producto. Varias opciones pueden compartir el mismo producto (todos los toppings con "Topping adicional" a 1.000) o cada una tener el suyo; es configurable.
- **Por qué**: un vaso incluye 2 toppings y 1 salsa, y si el cliente pide otro topping, es el mismo Kiwi: un solo registro, un solo agotado (D-06) y, más adelante, un solo insumo (RNF-05).
- **Línea de adiciones no fija**: el producto enlazado puede ser de cualquier línea. En la UI, el selector filtra por defecto las líneas cuyo nombre contiene "Adicion" (hoy "Adiciones - Dulces" y "Adiciones - Saladas"), con opción de ver todas. La carga inicial indica la línea de cada producto de adición que cree.
- **Consecuencias**: la 001 debe guardar en la venta el nombre de la opción junto al producto cobrado ("Topping adicional · Kiwi"), porque el producto puede ser compartido. Va en el design de la 001.

### D-11: Productos simples en lote

- Para el escenario 6 ("basta con ponerla en Bebidas"), `POST /api/menu/productos/desde-productos` recibe una categoría y una lista de productos existentes, y crea un producto del menú por cada uno, con una sola variante sin nombre corto, sin grupos y sin receta. En la 001 se agrega con un toque.
- Si un producto ya está enlazado como variante en otro producto del menú, igual se permite (el mismo producto puede aparecer en dos categorías). La UI lo advierte.

## 3. Modelo de datos

### 3.1 Cambios

Todas las tablas nuevas llevan `idCompania INTEGER NOT NULL` (constitución §3), y todas las consultas filtran por ella.

| Tabla | Cambio | Detalle |
|---|---|---|
| `categorias_menu` | Nueva | `idCategoriaMenu` PK, `idCompania`, `nombre` NN, `color` TEXT NN (hex), `icono` TEXT NN (`mdi-*`), `orden` INTEGER NN =0, `activa` INTEGER NN =1, `fechaRegistro`. UNIQUE `(idCompania, nombre COLLATE NOCASE)` |
| `productos_menu` | Nueva | `idProductoMenu` PK, `idCompania`, `idCategoriaMenu` NN FK → `categorias_menu` (RESTRICT), `nombre` NN, `descripcion` TEXT ='', `orden` INTEGER NN =0, `activo` INTEGER NN =1, `fechaRegistro`. UNIQUE `(idCompania, nombre COLLATE NOCASE)` |
| `variantes_producto_menu` | Nueva | `idVariante` PK, `idCompania`, `idProductoMenu` NN FK (CASCADE), `idProducto` FK → `productos` (RESTRICT), **nullable** (D-09), `nombreCorto` TEXT NN ='' ("16 oz"; vacío en productos de un solo tamaño), `orden` INTEGER NN =0, `agotado` INTEGER NN =0. UNIQUE `(idProductoMenu, idProducto)` |
| `opciones_menu` | Nueva | `idOpcion` PK, `idCompania`, `nombre` NN, `tipo` TEXT NN (`INGREDIENTE`, `TOPPING`, `SALSA`, `ADICION`), `sabor` TEXT NN (`DULCE`, `SALADA`), `idProducto` FK → `productos` (RESTRICT), nullable: **obligatorio** si `tipo = 'ADICION'`, opcional en los demás tipos (los habilita como adición, D-12), `activo` NN =1, `agotado` NN =0, `fechaRegistro`. UNIQUE `(idCompania, tipo, nombre COLLATE NOCASE)` (una salsa "Arequipe" y una adición "Arequipe" pueden convivir) |
| `grupos_opciones` | Nueva | `idGrupoOpciones` PK, `idCompania`, `nombre` NN, `tipo` TEXT NN (`SELECCION`, `ADICIONES`), `activo` NN =1, `fechaRegistro`. UNIQUE `(idCompania, nombre COLLATE NOCASE)` |
| `grupos_opciones_items` | Nueva | `idGrupoOpciones` NN FK (CASCADE), `idOpcion` NN FK (RESTRICT), `idCompania`, `orden` INTEGER NN =0. PK `(idGrupoOpciones, idOpcion)` |
| `productos_menu_grupos` | Nueva | `idProductoMenuGrupo` PK, `idCompania`, `idProductoMenu` NN FK (CASCADE), `idGrupoOpciones` NN FK (RESTRICT), `orden` INTEGER NN =0, `incluidas` INTEGER NN =0, `minimo` INTEGER NN =0, `permiteRepetir` INTEGER NN =0. UNIQUE `(idProductoMenu, idGrupoOpciones)`. En grupos `ADICIONES`, `incluidas`/`minimo` se ignoran (0) |
| `productos_menu_grupo_variantes` | Nueva | `idProductoMenuGrupo` NN FK (CASCADE), `idVariante` NN FK (CASCADE), `idCompania`, `incluidas` INTEGER NN, `minimo` INTEGER NN. PK `(idProductoMenuGrupo, idVariante)`. Excepción por tamaño (D-04) |
| `recetas_producto_menu` | Nueva | `idProductoMenu` NN FK (CASCADE), `idOpcion` NN FK (RESTRICT), `idCompania`, `removible` INTEGER NN =1, `orden` INTEGER NN =0. PK `(idProductoMenu, idOpcion)`. Solo opciones que no son `ADICION` |
| índices | Nuevos | `ix_productos_menu_categoria (idCategoriaMenu)`, `ix_variantes_producto (idProducto)`, `ix_opciones_producto (idProducto)`, `ix_grupos_items_opcion (idOpcion)`, `ix_recetas_opcion (idOpcion)` |

Ninguna tabla existente cambia. RNF-05 (insumos en el futuro): la feature de producción agregará una tabla `insumos_opcion (idOpcion, idProductoInsumo, cantidad)` y otra para la receta, sin rehacer lo de aquí, porque ingredientes, toppings y salsas ya son filas propias de `opciones_menu` reutilizadas por ID.

### 3.2 Migración

- [ ] `backend/sql/schema.sql`: los 9 `CREATE TABLE IF NOT EXISTS` y los índices `IF NOT EXISTS`, después de `productos`. Como las tablas son nuevas, el mismo SQL sirve para bases nuevas y existentes; no hace falta `ALTER`.
- [ ] `backend/src/db.js`: no requiere bloque de `ALTER`, porque `schema.sql` se ejecuta en cada arranque con `IF NOT EXISTS`. Se agrega solo un comentario que remite a esta feature.
- [ ] Backfill: ninguno. El menú se carga después con el script de §6.5.
- [ ] Riesgo para los datos existentes: **ninguno en el esquema** (solo tablas nuevas). El único cambio de comportamiento es D-07, que puede impedir eliminar un producto enlazado.

```sql
CREATE TABLE IF NOT EXISTS categorias_menu (
  idCategoriaMenu INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  idCompania INTEGER NOT NULL,
  nombre TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#1976d2',
  icono TEXT NOT NULL DEFAULT 'mdi-silverware-fork-knife',
  orden INTEGER NOT NULL DEFAULT 0,
  activa INTEGER NOT NULL DEFAULT 1,
  fechaRegistro TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_categorias_menu_nombre ON categorias_menu (idCompania, nombre COLLATE NOCASE);

CREATE TABLE IF NOT EXISTS productos_menu (
  idProductoMenu INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  idCompania INTEGER NOT NULL,
  idCategoriaMenu INTEGER NOT NULL REFERENCES categorias_menu (idCategoriaMenu) ON DELETE RESTRICT,
  nombre TEXT NOT NULL,
  descripcion TEXT NOT NULL DEFAULT '',
  orden INTEGER NOT NULL DEFAULT 0,
  activo INTEGER NOT NULL DEFAULT 1,
  fechaRegistro TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_productos_menu_nombre ON productos_menu (idCompania, nombre COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS ix_productos_menu_categoria ON productos_menu (idCategoriaMenu);

CREATE TABLE IF NOT EXISTS variantes_producto_menu (
  idVariante INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  idCompania INTEGER NOT NULL,
  idProductoMenu INTEGER NOT NULL REFERENCES productos_menu (idProductoMenu) ON DELETE CASCADE,
  idProducto INTEGER REFERENCES productos (idProducto) ON DELETE RESTRICT,
  nombreCorto TEXT NOT NULL DEFAULT '',
  orden INTEGER NOT NULL DEFAULT 0,
  agotado INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_variantes_producto ON variantes_producto_menu (idProductoMenu, idProducto);
CREATE INDEX IF NOT EXISTS ix_variantes_producto ON variantes_producto_menu (idProducto);

CREATE TABLE IF NOT EXISTS opciones_menu (
  idOpcion INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  idCompania INTEGER NOT NULL,
  nombre TEXT NOT NULL,
  tipo TEXT NOT NULL CHECK (tipo IN ('INGREDIENTE', 'TOPPING', 'SALSA', 'ADICION')),
  sabor TEXT NOT NULL CHECK (sabor IN ('DULCE', 'SALADA')),
  idProducto INTEGER REFERENCES productos (idProducto) ON DELETE RESTRICT,
  activo INTEGER NOT NULL DEFAULT 1,
  agotado INTEGER NOT NULL DEFAULT 0,
  fechaRegistro TEXT,
  CHECK (tipo <> 'ADICION' OR idProducto IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_opciones_menu_nombre ON opciones_menu (idCompania, tipo, nombre COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS ix_opciones_producto ON opciones_menu (idProducto);

CREATE TABLE IF NOT EXISTS grupos_opciones (
  idGrupoOpciones INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  idCompania INTEGER NOT NULL,
  nombre TEXT NOT NULL,
  tipo TEXT NOT NULL CHECK (tipo IN ('SELECCION', 'ADICIONES')),
  activo INTEGER NOT NULL DEFAULT 1,
  fechaRegistro TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_grupos_opciones_nombre ON grupos_opciones (idCompania, nombre COLLATE NOCASE);

CREATE TABLE IF NOT EXISTS grupos_opciones_items (
  idGrupoOpciones INTEGER NOT NULL REFERENCES grupos_opciones (idGrupoOpciones) ON DELETE CASCADE,
  idOpcion INTEGER NOT NULL REFERENCES opciones_menu (idOpcion) ON DELETE RESTRICT,
  idCompania INTEGER NOT NULL,
  orden INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (idGrupoOpciones, idOpcion)
);
CREATE INDEX IF NOT EXISTS ix_grupos_items_opcion ON grupos_opciones_items (idOpcion);

CREATE TABLE IF NOT EXISTS productos_menu_grupos (
  idProductoMenuGrupo INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  idCompania INTEGER NOT NULL,
  idProductoMenu INTEGER NOT NULL REFERENCES productos_menu (idProductoMenu) ON DELETE CASCADE,
  idGrupoOpciones INTEGER NOT NULL REFERENCES grupos_opciones (idGrupoOpciones) ON DELETE RESTRICT,
  orden INTEGER NOT NULL DEFAULT 0,
  incluidas INTEGER NOT NULL DEFAULT 0,
  minimo INTEGER NOT NULL DEFAULT 0,
  permiteRepetir INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_productos_menu_grupos ON productos_menu_grupos (idProductoMenu, idGrupoOpciones);

CREATE TABLE IF NOT EXISTS productos_menu_grupo_variantes (
  idProductoMenuGrupo INTEGER NOT NULL REFERENCES productos_menu_grupos (idProductoMenuGrupo) ON DELETE CASCADE,
  idVariante INTEGER NOT NULL REFERENCES variantes_producto_menu (idVariante) ON DELETE CASCADE,
  idCompania INTEGER NOT NULL,
  incluidas INTEGER NOT NULL,
  minimo INTEGER NOT NULL,
  PRIMARY KEY (idProductoMenuGrupo, idVariante)
);

CREATE TABLE IF NOT EXISTS recetas_producto_menu (
  idProductoMenu INTEGER NOT NULL REFERENCES productos_menu (idProductoMenu) ON DELETE CASCADE,
  idOpcion INTEGER NOT NULL REFERENCES opciones_menu (idOpcion) ON DELETE RESTRICT,
  idCompania INTEGER NOT NULL,
  removible INTEGER NOT NULL DEFAULT 1,
  orden INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (idProductoMenu, idOpcion)
);
CREATE INDEX IF NOT EXISTS ix_recetas_opcion ON recetas_producto_menu (idOpcion);
```

### 3.3 Diagrama

```mermaid
erDiagram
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
    variantes_producto_menu ||--o{ productos_menu_grupo_variantes : idVariante
    productos_menu ||--o{ recetas_producto_menu : idProductoMenu
    opciones_menu ||--o{ recetas_producto_menu : idOpcion
```

## 4. API

Todas detrás de autenticación, filtradas por `companiaId(req)`, escrituras multi-tabla en `db.transaction`, 401 solo para sesión inválida. Toda referencia recibida (categoría, producto, opción, grupo, variante) se valida contra la compañía activa (400 si no existe en ella).

### 4.1 Catálogos (vía `registrarCatalogo`, D-08)

| Método | Ruta | Request | Response | Errores |
|---|---|---|---|---|
| GET | `/api/menu/categorias` | `?incluirInactivas=1` | `[{ idCategoriaMenu, nombre, color, icono, orden, activa, cantidadProductos }]` por `orden, nombre` | — |
| POST / PUT | `/api/menu/categorias[/:id]` | `{ nombre, color?, icono?, orden?, activa? }` | categoría | 400; 409 nombre duplicado |
| DELETE | `/api/menu/categorias/:id` | — | 204 | 409 `EN_USO { cantidadProductos }` → la UI ofrece desactivar (CA-01) |
| PUT | `/api/menu/categorias/orden` | `{ ids: [idCategoriaMenu…] }` | `[categorías]` | 400 si falta alguna o sobra |
| GET | `/api/menu/opciones` | `?incluirInactivas=1&tipo=` | `[{ idOpcion, nombre, tipo, sabor, idProducto, producto, precio, activo, agotado, cantidadGrupos, cantidadRecetas }]`; `precio`/`producto` son columnas calculadas desde `productos` | — |
| POST / PUT | `/api/menu/opciones[/:id]` | `{ nombre, tipo, sabor, idProducto?, activo?, agotado? }` | opción | 400 tipo o sabor inválido; 400 `ADICION` sin producto; 400 cambiar el tipo de una opción que está en grupos o recetas; 409 duplicado |
| DELETE | `/api/menu/opciones/:id` | — | 204 | 409 `EN_USO { cantidadGrupos, cantidadRecetas }` |
| GET | `/api/menu/grupos` | `?incluirInactivas=1` | `[{ idGrupoOpciones, nombre, tipo, activo, opciones: [{ idOpcion, nombre, tipo, sabor, agotado, precio }], cantidadProductos }]` | — |
| POST / PUT | `/api/menu/grupos[/:id]` | `{ nombre, tipo, activo? }` | grupo | 400; 409; 400 cambiar el tipo si tiene opciones |
| PUT | `/api/menu/grupos/:id/opciones` | `{ idOpciones: [ordenadas] }` | grupo con opciones | 400 si alguna opción no es compatible con el tipo del grupo (D-03, D-12): en `ADICIONES`, una opción sin producto |
| DELETE | `/api/menu/grupos/:id` | — | 204 | 409 `EN_USO { cantidadProductos }` |

### 4.2 Productos del menú

| Método | Ruta | Request | Response | Errores |
|---|---|---|---|---|
| GET | `/api/menu/productos` | `?idCategoriaMenu=&incluirInactivos=1` | `[{ idProductoMenu, nombre, idCategoriaMenu, categoria, orden, activo, cantidadVariantes, precioDesde, completo }]` | — |
| GET | `/api/menu/productos/:id` | — | árbol completo (abajo) | 404 |
| POST | `/api/menu/productos` | árbol sin IDs | 201 árbol | 400 validaciones (§6.1); 409 nombre duplicado |
| PUT | `/api/menu/productos/:id` | árbol (D-05) | árbol | 404; 400; 409 |
| DELETE | `/api/menu/productos/:id` | — | 204 (borra en cascada su configuración; no toca `productos` ni ventas) | 404 |
| POST | `/api/menu/productos/:id/copiar` | `{ nombre, idCategoriaMenu? }` | 201 árbol nuevo (D-09) | 404; 409 |
| POST | `/api/menu/productos/desde-productos` | `{ idCategoriaMenu, idProductos: [] }` | `{ creados: [{ idProductoMenu, nombre }], omitidos: [{ idProducto, motivo }] }` (D-11; omite si ya existe un producto del menú con ese nombre) | 400 lista vacía o categoría inválida |
| PUT | `/api/menu/productos/orden` | `{ idCategoriaMenu, ids: [] }` | lista | 400 |
| PATCH | `/api/menu/variantes/:id/agotado` | `{ agotado: true\|false }` | variante | 404 |

Árbol de un producto del menú:

```json
{
  "idProductoMenu": 7, "nombre": "Fresas con crema", "idCategoriaMenu": 1,
  "descripcion": "", "orden": 0, "activo": 1, "completo": true,
  "variantes": [
    { "idVariante": 21, "nombreCorto": "16 oz", "idProducto": 22, "producto": "Fresas con crema 16oz",
      "precio": 16000, "orden": 2, "agotado": 0 }
  ],
  "grupos": [
    { "idGrupoOpciones": 3, "nombre": "Salsas", "tipo": "SELECCION", "orden": 2,
      "incluidas": 1, "minimo": 1, "permiteRepetir": 0,
      "excepciones": [{ "idVariante": 24, "incluidas": 2, "minimo": 2 }] },
    { "idGrupoOpciones": 5, "nombre": "Adiciones dulces", "tipo": "ADICIONES", "orden": 9,
      "incluidas": 0, "minimo": 0, "permiteRepetir": 0, "excepciones": [] }
  ],
  "receta": [{ "idOpcion": 40, "nombre": "Queso", "removible": 0, "orden": 2 }]
}
```

Las `excepciones` de un producto nuevo o de variantes nuevas se envían con `idVariante` o, si la variante aún no tiene ID, con `indiceVariante` (posición en el arreglo `variantes`); el backend resuelve el ID dentro de la transacción.

### 4.3 Carta resuelta (D-10)

| Método | Ruta | Request | Response |
|---|---|---|---|
| GET | `/api/menu/carta` | `?incluirAgotados=1` (para la pestaña Agotados y la vista previa) | ver abajo |

```json
{
  "categorias": [
    { "idCategoriaMenu": 1, "nombre": "Fresas", "color": "#e91e63", "icono": "mdi-fruit-cherries",
      "productos": [
        { "idProductoMenu": 7, "nombre": "Fresas con crema", "precioDesde": 7000, "simple": false,
          "variantes": [{ "idVariante": 21, "nombreCorto": "16 oz", "idProducto": 22, "precio": 16000, "agotado": 0 }],
          "pasos": [
            { "tipo": "VARIANTE" },
            { "tipo": "SELECCION", "idGrupoOpciones": 3, "nombre": "Salsas", "permiteRepetir": false,
              "reglas": { "21": { "incluidas": 1, "minimo": 1 }, "24": { "incluidas": 2, "minimo": 2 } },
              "opciones": [{ "idOpcion": 11, "nombre": "Mora", "agotado": 0 }] },
            { "tipo": "RECETA", "ingredientes": [{ "idOpcion": 40, "nombre": "Queso", "removible": false }] },
            { "tipo": "ADICIONES", "grupos": [{ "idGrupoOpciones": 5, "nombre": "Adiciones dulces",
              "opciones": [{ "idOpcion": 60, "nombre": "Nutella", "idProducto": 33, "precio": 3000, "agotado": 0 }] }] }
          ] }
      ] }
  ]
}
```

Reglas de armado: solo categorías activas con al menos un producto ofrecible; productos activos y completos (D-09); el paso `VARIANTE` solo si hay más de una variante; los grupos inactivos u opciones inactivas no aparecen; las agotadas no aparecen salvo con `incluirAgotados=1`; los pasos sin opciones o sin ingredientes removibles se omiten; los ingredientes de la receta se listan siempre con su marca `agotado` (para que cocina sepa la receta completa), no se ocultan; `simple = true` si no queda ningún paso (001 RF-03, CA-16). `reglas` trae la regla efectiva por `idVariante` (D-04).

### 4.4 Cambio en ruta existente

| Método | Ruta | Cambio |
|---|---|---|
| DELETE | `/api/productos/:id` | 409 `EN_MENU { variantes: [nombres], opciones: [nombres] }` si el producto está enlazado (D-07). Sin cambios en otro caso. |

## 5. Interfaz

### 5.1 Pantallas y navegación

| Elemento | Cambio |
|---|---|
| `frontend/src/views/MenuView.vue` | Nueva. Pestañas *Productos*, *Opciones*, *Grupos*, *Categorías*, *Agotados*. La pestaña se refleja en la URL (`/menu?tab=agotados`). |
| `frontend/src/components/menu/ProductoMenuEditor.vue` | Nuevo. Editor a pantalla completa de un producto del menú (§5.2). |
| `frontend/src/components/menu/OpcionesMenuPanel.vue` | Nuevo. Lista filtrable por tipo (chips) con crear y editar en diálogo. |
| `frontend/src/components/menu/GruposOpcionesPanel.vue` | Nuevo. Grupos con sus opciones; selector de opciones con casillas y botones ▲▼ para ordenar. |
| `frontend/src/components/menu/CategoriasMenuPanel.vue` | Nuevo. Tarjetas con color e ícono, ▲▼ para ordenar, paleta de 10 colores y 16 íconos. |
| `frontend/src/components/menu/AgotadosPanel.vue` | Nuevo. Interruptores grandes por opción y por tamaño, agrupados por tipo, con buscador. |
| `frontend/src/components/menu/VistaPreviaPasos.vue` | Nuevo. Secuencia de pasos de un producto a partir de la carta (RF-10). |
| `frontend/src/components/menu/AgregarProductosSimplesDialog.vue` | Nuevo. Elegir varios productos existentes y una categoría (D-11). |
| `router.js` / `App.vue` | Ruta `/menu` e ítem de menú **Menú** (`mdi-silverware-fork-knife`) después de *Clasificación*. |
| `ProductosView.vue` | Muestra el mensaje del 409 `EN_MENU` al eliminar. |

No se reutiliza `CatalogoCrud.vue` porque sus formularios solo tienen nombre; los paneles nuevos siguen su mismo estilo (tarjetas, menú ⋮, diálogo de 409 con "Desactivar").

### 5.2 Flujo y bocetos

**Menú → Productos** (celular 360 px; en tablet y escritorio las tarjetas pasan a 2–4 columnas):

```
┌──────────────────────────────┐
│ Menú                         │
│ [Productos][Opciones][Grupos]│  pestañas con scroll
│ [Categorías][Agotados]       │
├──────────────────────────────┤
│ [+ Producto] [+ Simples]     │
│ (Fresas)(Crepes dulce)(...)  │  chips por categoría
│ ┌──────────────────────────┐ │
│ │▌Fresas con crema       ⋮ │ │  ⋮ = Editar / Copiar / Desactivar / Eliminar
│ │▌4 tamaños · desde $7.000 │ │  barra con el color de la categoría
│ └──────────────────────────┘ │
│ ┌──────────────────────────┐ │
│ │▌Fresas con helado  ⚠Inc. │ │  incompleto: tamaños sin enlazar (D-09)
│ └──────────────────────────┘ │
└──────────────────────────────┘
```

**Editor de producto** (pantalla completa en `xs` y `sm`; diálogo de 900 px en `md+`). Secciones en paneles desplegables, una abierta a la vez:

```
┌──────────────────────────────┐
│ ✕  Fresas con crema  [Guardar]│
├──────────────────────────────┤
│ ▸ Datos                      │  nombre, categoría, descripción, activo
│ ▾ Tamaños (4)                │
│   ┌────────────────────────┐ │
│   │ 16 oz                  │ │  nombre corto
│   │ Fresas con crema 16oz ▾│ │  producto enlazado (buscador)
│   │ $16.000      ▲ ▼  🗑   │ │  precio leído del producto
│   └────────────────────────┘ │
│   [+ Tamaño]                 │
│ ▸ Opciones a elegir (3)      │  grupos SELECCION
│ ▸ Receta base (0)            │
│ ▸ Adiciones (Dulces)         │  grupos ADICIONES: casillas
│ ▸ Vista previa               │
└──────────────────────────────┘
```

**Opciones a elegir → un grupo**:

```
┌────────────────────────────┐
│ Salsas            ▲ ▼  🗑  │
│ Incluye   [ − ]  1  [ + ]  │  botones de 48 px, sin teclado
│ Mínimo    [ − ]  1  [ + ]  │  0 ≤ mínimo ≤ incluye
│ ☐ Permitir repetir         │
│ ☑ Distinto por tamaño      │
│   9 oz   incluye 1  mín 1  │
│   24 oz  incluye [−]2[+]   │  solo se guardan las que difieren
└────────────────────────────┘
[+ Agregar grupo ▾]            lista de grupos SELECCION activos
```

**Receta base**: lista de ingredientes con interruptor "Se puede quitar" y ▲▼; "+ Ingrediente" abre un buscador de opciones que no son adiciones.

**Agotados** (CA-07):

```
┌──────────────────────────────┐
│ 🔍 Buscar                    │
│ Toppings                     │
│  Kiwi                 [ ●○ ] │  interruptor de 48 px
│  Mango                [ ○● ] │
│ Salsas …                     │
│ Tamaños                      │
│  Fresas con crema · 24 oz [ ]│
└──────────────────────────────┘
```

Desde la vista **Menú**, marcar un agotado toma 2 toques (pestaña *Agotados* + interruptor). Desde cualquier otra pantalla en tablet horizontal o computador, con el menú lateral abierto, son 3 (Menú → Agotados → interruptor), así que se cumple RNF-01. En celular el menú lateral suma un toque; la 001 agregará un acceso directo a Agotados desde la toma de pedido.

### 5.3 Touch y responsive

- Botones, filas e interruptores ≥ 48 px. Las cantidades se cambian con botones − / + y el orden con ▲ ▼, nunca arrastrando.
- `xs`: una columna, editores y diálogos a pantalla completa (`:fullscreen="$vuetify.display.smAndDown"`), botón Guardar fijo arriba. `md+`: tarjetas en cuadrícula y diálogos de 560 a 900 px.
- Estados: *cargando* (skeleton), *vacío* (texto guía con el siguiente paso, por ejemplo "Crea primero las categorías"), *error* (`v-alert` con el mensaje de la API). Los 409 `EN_USO` abren el mismo diálogo "No se puede eliminar… ¿Desactivar?" que en Clasificación.
- Sin scroll horizontal: las pestañas usan `show-arrows` y las tablas se reemplazan por tarjetas en `xs`.

## 6. Reglas de negocio y cálculos

### 6.1 Validaciones al guardar un producto del menú

- Nombre obligatorio, categoría de la compañía (activa, salvo que ya fuera la suya).
- Al menos una variante. Nombres cortos distintos dentro del producto (sin distinguir mayúsculas); con una sola variante puede ir vacío.
- `idProducto` de cada variante: de la compañía, sin repetir dentro del producto. Puede ser NULL solo si viene de una copia (D-09); el producto queda incompleto.
- Grupos: activos (salvo que ya estuvieran asignados), sin repetir. En `SELECCION`: `incluidas ≥ 1` y `0 ≤ minimo ≤ incluidas`, también en cada excepción. En `ADICIONES`: se guardan `incluidas = minimo = 0`.
- Excepciones solo para variantes del mismo producto; si una excepción es igual a la regla por defecto, no se guarda.
- Receta: opciones de la compañía que no sean `ADICION`, sin repetir.

### 6.2 Precio

- Precio de una variante = `productos.precioVenta` actual del producto enlazado. `precioDesde` = el menor precio entre las variantes no agotadas (o entre todas si todas están agotadas).
- Precio de una opción pedida como adición = `productos.precioVenta` de su producto. Esa misma opción elegida dentro de un grupo `SELECCION` o en la receta no se cobra (RF-03, RF-06, D-12).
- Nada de esto se copia en ventas en esta feature; la 001 guardará la copia al vender (001 RNF-05).

### 6.3 Regla efectiva (D-04)

`reglaEfectiva(grupoAsignado, idVariante)` = la excepción de esa variante si existe; si no, `{ incluidas, minimo }` de la asignación. Máximo = incluidas (D-02).

### 6.4 Producto completo

`completo` = tiene al menos un tamaño y todos tienen `idProducto` (es lo que marca "Incompleto" en la lista). La carta exige además que el producto y su categoría estén activos.

### 6.5 Carga inicial (P-06)

- `backend/scripts/cargar-menu-inicial.js <archivo.json> [idCompania=1]`. Corre contra la base real como los demás scripts (`node scripts/...` desde `backend/`), pero primero se prueba con una copia de producción.
- Formato del JSON: `categorias[]`, `opciones[]` (`nombre`, `tipo`, `sabor` y, si se puede pedir como adición, `producto` existente o `precio` + `linea` para crearlo), `grupos[]` (`nombre`, `tipo`, `opciones[]` por nombre) y `productos[]` (`nombre`, `categoria`, `variantes[]` con `nombreCorto` y `producto` por descripción, `grupos[]` con `incluidas`, `minimo` y `porTamano`, `receta[]`, `adiciones[]`).
- Las referencias a productos se resuelven por `descripcion` exacta (sin distinguir mayúsculas ni espacios de más). Si una opción trae `precio` y `linea` en lugar de `producto`, el script crea el producto en esa línea con el precio indicado, existencia 0 y stock 0, con código de `siguienteCodigoProducto`. Si la línea no existe, el script se detiene.
- Todo dentro de una transacción. Marcador `MENU_INICIAL_V1_<idCompania>` en `comun` para no correr dos veces. Antes de escribir imprime un resumen ("se crearán N categorías, M opciones, K productos de adición nuevos…") y solo escribe con `--aplicar`.
- `backend/scripts/validate-menu-inicial.js` comprueba conteos, que toda opción de tipo `ADICION` y toda opción de un grupo `ADICIONES` tenga producto.
- El usuario entrega su lista del menú; la convertimos a este JSON en la fase de implementación.

## 7. Impacto en caja, inventario y reportes

| Área | Impacto | Cambio necesario |
|---|---|---|
| `/api/caja/resumen` | ninguno | — |
| `/api/caja/movimientos` | ninguno | — |
| Inventario (`existencia`) | ninguno; la carga inicial crea productos de adición con existencia 0 | — |
| Reportes | ninguno en esta feature. Al vender (001), las adiciones contarán como renglones de su producto en la línea Adiciones (D-01) | — |
| Pantalla de pedidos | ninguno | — |
| Productos | DELETE puede responder 409 `EN_MENU` (D-07); la carga inicial agrega productos de adición | §4.4 |

CA-09 se cumple por construcción: ninguna ruta de esta feature escribe en tablas existentes, salvo la carga inicial que **agrega** productos de adición (que no tienen ventas ni afectan caja).

## 8. Seguridad y permisos

Rutas detrás del middleware de autenticación. Cualquier usuario puede configurar y marcar agotados (P-07); no se aplican permisos por rol.

## 9. Compatibilidad

- Ventas, Productos, Caja y Reportes funcionan igual. Las tablas nuevas empiezan vacías; sin configuración, la vista Menú muestra el estado vacío y la carta responde `{ categorias: [] }`.
- Los cambios en `registrarCatalogo` son opcionales y no alteran líneas, centros ni tipos (D-08).
- La forma de las respuestas existentes no cambia.

## 10. Riesgos y mitigaciones

| Riesgo | Probabilidad / impacto | Mitigación |
|---|---|---|
| Un tamaño enlazado al producto equivocado cobra mal en la 001 | Media / medio | El editor muestra el nombre y el precio del producto enlazado junto a cada tamaño; la vista previa muestra precio por tamaño. |
| Eliminar un producto en Productos rompe el menú | Baja / medio | D-07: 409 `EN_MENU` y FK `RESTRICT`. |
| La carga inicial crea productos duplicados o mal escritos | Media / bajo | Modo de simulación por defecto con resumen, `--aplicar` explícito, marcador en `comun`, prueba con copia de producción y script de validación. |
| `PUT` de reemplazo completo pierde datos si el editor envía un árbol incompleto | Baja / medio | Validación estricta en el backend (§6.1); el editor siempre carga el árbol con `GET :id` antes de editar; transacción única. |
| La carta crece y tarda en cargar en la tablet | Baja / bajo | Son decenas de productos y opciones; una sola consulta por tabla armada en memoria. Se mide en la 001. |
| `CHECK` en `opciones_menu` rechaza datos de la carga | Baja / bajo | El script valida antes de insertar y reporta qué fila falla. |

## 11. Trazabilidad

| Requisito / criterio | Dónde se resuelve |
|---|---|
| RF-01, CA-01 | §3 `categorias_menu`, §4.1 categorías y `/orden`, §5 `CategoriasMenuPanel` |
| RF-02, CA-02 | D-01, D-11, §3 `productos_menu` y `variantes_producto_menu`, §4.2, §5 editor *Tamaños* |
| RF-03, CA-03 | D-03, §3 `opciones_menu`, §4.1 opciones, §5 `OpcionesMenuPanel` |
| RF-04, CA-03 | §3 `grupos_opciones` e items, §4.1 grupos, §5 `GruposOpcionesPanel` |
| RF-05, CA-04 | D-02, D-04, §3 `productos_menu_grupos` y `_grupo_variantes`, §6.3, §5 boceto de grupo |
| RF-06, CA-05 | §3 `recetas_producto_menu`, §5 *Receta base* |
| RF-07, CA-06 | D-03 (grupos `ADICIONES`), §5 *Adiciones* |
| RF-08, CA-07 | D-06, §4.1 PUT opciones, §4.2 PATCH variantes, §5 `AgotadosPanel` |
| RF-09, CA-08 | D-09, §4.2 `/copiar` |
| RF-10, CA-11 | D-10, §4.3 carta, §5 `VistaPreviaPasos` |
| RNF-01 | §5.3, §5.2 conteo de toques en Agotados |
| RNF-02, CA-10 | `idCompania` en las 9 tablas, §4 validación de referencias |
| RNF-03, CA-09 | §7, §9, D-07 |
| RNF-04 | Ninguna tabla de ventas se toca; la 001 guarda copias |
| RNF-05 | §3.1 nota sobre insumos |
| P-06 | §6.5 |

## Historial

| Fecha | Cambio |
|---|---|
| 2026-11-28 | Borrador inicial |
| 2026-11-28 | Design aprobado por el usuario |
| 2026-11-28 | D-12: toppings, salsas e ingredientes también pueden ser adiciones (producto enlazado opcional); `CHECK` de `opciones_menu` relajado; línea de adiciones elegible. Ajuste pedido y aprobado por el usuario junto con el plan. |
| 2026-11-28 | Implementación: §6.4 aclara que `completo` solo mira los tamaños enlazados; §4.3 aclara que los ingredientes de la receta se listan con su marca de agotado. |
