---
feature: 004-configuracion-de-productos-armables
fase: plan
estado: aprobado        # borrador | en-revision | aprobado
design: ./design.md     # debe estar aprobado
rama: feat/004-configuracion-de-productos-armables
creado: 2026-11-28
aprobado: 2026-11-28
---

# Plan: Configuración de productos armables (menú y ensambles)

> Parte el `design.md` aprobado en tareas pequeñas y ordenadas. Cada tarea deja la app funcionando y se puede verificar sola. Aquí no se toman decisiones de diseño nuevas; si aparece una, se vuelve a `design.md`.

## 1. Preparación

- [ ] Rama `feat/004-configuracion-de-productos-armables` creada desde `feat/danielvaldes` actualizada (donde están 002 y 003). Al terminar se integra de vuelta en `feat/danielvaldes`, como se hizo con 002 y 003.
- [x] Backup de producción del 2026-11-28 16:54 (`Descargas/dela-pos-2026-11-28-16-54-32.sqlite`, `integrity_check` ok) copiado en `C:\pos-pruebas-004\sublime-pos.sqlite` y en `C:\pos-pruebas-004-intacta\` para repetir pruebas desde cero.
- [x] Valores de referencia sobre la copia: 31 productos, `SUM(existencia)` 16.593; noviembre de 2026: 53 ventas, `SUM(monto)` 1.346.000, `SUM(pago)` 1.330.000; 25 compras por 809.965. Líneas: 9 (incluye "Adiciones - Dulces" con 3 productos y "Adiciones - Saladas" con 0). Caja y ventas por línea de noviembre se toman por API en T-01.
- [ ] Backend local contra la copia: `$env:DATA_DIR="C:\pos-pruebas-004"; npm run dev:backend`, y el frontend con `npm run dev:frontend`.
- [ ] Para la tarea T-15: la lista del menú del usuario (categorías, productos con sus tamaños, toppings estándar y premium, salsas, recetas de los salados y adiciones con su precio).

## 2. Tareas

### T-01: Tablas del menú

- **Cubre**: estructura de RF-01 a RF-08; RNF-02, RNF-05
- **Depende de**: —
- **Archivos**: `backend/sql/schema.sql`, `backend/src/db.js` (solo un comentario que remite a esta feature)
- **Pasos**: agregar al final de `schema.sql`, después de `productos` y `lineas_producto`, los 9 `CREATE TABLE IF NOT EXISTS` y sus índices tal como están en design §3.2.
- **Verificación**:
  - Doble arranque sin errores contra la copia y contra una carpeta vacía (base nueva).
  - `SELECT name FROM sqlite_master` muestra las 9 tablas.
  - En la copia: una adición sin producto y una salsa con producto son rechazadas por el `CHECK`; borrar un producto enlazado falla por FK.
  - Conteo de `productos`, `SUM(existencia)` y Caja de noviembre iguales a la referencia.

### T-02: Extensión de `registrarCatalogo` y categorías de menú

- **Cubre**: RF-01; CA-01 (backend); D-08
- **Depende de**: T-01
- **Archivos**: `backend/src/server.js`
- **Pasos**:
  1. Parámetros opcionales `ordenarPor` y `columnasCalculadas` en `registrarCatalogo`; las columnas calculadas no participan en el chequeo `EN_USO`.
  2. Registrar `/api/menu/categorias` con `camposExtra` `color` (hex válido), `icono` (`mdi-*`) y `orden` (entero ≥ 0), uso `cantidadProductos` y `ordenarPor: 't.orden, t.nombre COLLATE NOCASE'`.
  3. `PUT /api/menu/categorias/orden` (en transacción; 400 si los IDs no coinciden exactamente con las categorías de la compañía).
- **Verificación** con `curl`:
  - Crear 5 categorías, duplicar un nombre (409), reordenar y confirmar el orden en el GET.
  - Eliminar una categoría sin productos (204).
  - Aislamiento: con `x-compania-id: 2` no aparecen.
  - Regresión: `/api/lineas-producto`, `/api/centros-costo` y `/api/tipos-gasto` responden igual que antes (mismo orden y campos).

### T-03: Catálogo de opciones

- **Cubre**: RF-03, RF-08 (opciones); CA-03 (backend)
- **Depende de**: T-02
- **Archivos**: `backend/src/server.js`
- **Pasos**: registrar `/api/menu/opciones` con `camposExtra` `tipo`, `sabor`, `idProducto` y `agotado`, columnas calculadas `producto` y `precio` desde `productos`, usos `cantidadGrupos` y `cantidadRecetas`, y filtro `?tipo=`. Validaciones del design §4.1 y D-12: tipo y sabor válidos, producto obligatorio para `ADICION` y opcional en los demás tipos (siempre de la compañía), sin cambiar el tipo si la opción está en uso. Los errores del `CHECK` se devuelven como 400 con mensaje claro, nunca como 500.
- **Verificación** con `curl`:
  - Crear la salsa "Arequipe" y la adición "Arequipe" (ambas OK; nombre duplicado en el mismo tipo → 409).
  - Adición sin producto → 400. Topping "Kiwi" con producto "Topping adicional" → OK, con `precio` 1.000; topping sin producto → OK, `precio` null.
  - El GET de la adición trae `precio` igual a `productos.precioVenta`; cambiar el precio en Productos se refleja en el GET.
  - Marcar `agotado: 1` y volver a 0.

### T-04: Grupos de opciones

- **Cubre**: RF-04; CA-03 (backend); D-03
- **Depende de**: T-03
- **Archivos**: `backend/src/server.js`
- **Pasos**:
  1. Registrar `/api/menu/grupos` con `camposExtra` `tipo` y uso `cantidadProductos`.
  2. El GET agrega `opciones` ordenadas, con una consulta por lista, no una por grupo.
  3. `PUT /api/menu/grupos/:id/opciones` reemplaza las opciones del grupo en una transacción y valida la compatibilidad de tipos (D-03).
  4. No se puede cambiar el tipo de un grupo que tiene opciones.
- **Verificación**:
  - Crear "Salsas" (`SELECCION`) con 4 salsas en un orden y releerlas en ese orden.
  - Intentar meter una adición pura en "Salsas" → 400.
  - Crear "Adiciones dulces" (`ADICIONES`) con Nutella y Kiwi (topping con producto) → OK; con un topping sin producto → 400 (D-12).
  - Eliminar una opción que está en un grupo → 409 `EN_USO`.

### T-05: Productos del menú: listar, leer, crear, editar y eliminar

- **Cubre**: RF-02, RF-05, RF-06, RF-07; CA-02, CA-04, CA-05, CA-06 (backend); D-01, D-02, D-04, D-05
- **Depende de**: T-04
- **Archivos**: `backend/src/server.js`
- **Pasos**:
  1. Función `leerProductoMenu(idCompania, id)` que arma el árbol del design §4.2 (variantes con producto y precio, grupos con excepciones, receta).
  2. Función `validarArbolProductoMenu(idCompania, arbol, actual)` con todas las reglas de design §6.1.
  3. `GET /api/menu/productos` (con `precioDesde` y `completo`) y `GET /api/menu/productos/:id`.
  4. `POST` y `PUT` en una transacción: variantes actualizadas por `idVariante` (las que faltan se borran y las nuevas se insertan), y grupos, excepciones y receta reemplazados. Las excepciones se resuelven por `idVariante` o por `indiceVariante`; las que son iguales a la regla por defecto se descartan.
  5. `DELETE /api/menu/productos/:id`.
- **Verificación** con `curl`, sobre la copia:
  - Crear "Fresas con crema" con 4 tamaños enlazados a los productos de fresas existentes, "Salsas" con incluidas 1 / mínimo 1 y excepción en 24 oz de 2 / 2, toppings estándar y premium con 1 / 1 y "Adiciones dulces". El GET devuelve el mismo árbol y los precios de Productos (CA-02, CA-04).
  - Editar: quitar un tamaño y agregar otro; los `idVariante` de los que quedan no cambian, y la excepción del tamaño borrado desaparece.
  - Crear "Crepe hawaiano" con receta jamón, piña y queso (no removible) y solo "Adiciones saladas" (CA-05, CA-06).
  - Validaciones: mínimo > incluidas → 400; producto de otra compañía → 400; tamaño repetido → 400.
  - Eliminar el producto del menú → 204, y `productos` queda intacto.

### T-06: Copiar, productos simples en lote, orden y agotado de tamaños

- **Cubre**: RF-02 (productos simples), RF-08 (tamaños), RF-09; CA-08 (backend); D-09, D-11
- **Depende de**: T-05
- **Archivos**: `backend/src/server.js`
- **Pasos**:
  1. `POST /api/menu/productos/:id/copiar`: variantes sin `idProducto` y excepciones mapeadas a las variantes nuevas.
  2. `POST /api/menu/productos/desde-productos`.
  3. `PUT /api/menu/productos/orden`.
  4. `PATCH /api/menu/variantes/:id/agotado`.
- **Verificación**:
  - Copiar "Fresas con crema" a "Fresas con helado": mismos grupos, reglas, excepciones y adiciones; `completo: false`. Cambiar la copia no altera el original (CA-08).
  - Agregar Coca-Cola, Agua y Postobón a "Bebidas" en un solo llamado: 3 productos del menú con una variante cada uno; repetir el llamado los omite por nombre.
  - Marcar agotado el 24 oz y desmarcarlo.

### T-07: Carta resuelta

- **Cubre**: RF-08, RF-10; CA-07, CA-11 (backend); D-06, D-10
- **Depende de**: T-06
- **Archivos**: `backend/src/server.js`
- **Pasos**: `GET /api/menu/carta` con las reglas de armado de design §4.3, a partir de una consulta por tabla y armado en memoria, usando `reglaEfectiva` (design §6.3).
- **Verificación**:
  - Fresas con crema: pasos VARIANTE → toppings estándar → toppings premium → salsas (reglas 1 y 2 según tamaño) → adiciones dulces; sin paso RECETA si no tiene receta.
  - Coca-Cola: `simple: true`, sin pasos.
  - Marcar "Kiwi" agotado: desaparece de todos los productos que lo usan; con `incluirAgotados=1` aparece marcado (CA-07).
  - "Fresas con helado" incompleto no aparece.
  - Categoría desactivada no aparece.
  - Tiempo de respuesta con el menú cargado < 200 ms en local.

### T-08: Protección de productos enlazados

- **Cubre**: RNF-03; D-07
- **Depende de**: T-05
- **Archivos**: `backend/src/server.js` (`DELETE /api/productos/:id`), `frontend/src/views/ProductosView.vue`
- **Pasos**: antes de borrar, buscar variantes y opciones que usan el producto; si hay, 409 `EN_MENU` con sus nombres. En Productos, mostrar el mensaje en lugar del error genérico.
- **Verificación**:
  - Intentar eliminar "Fresas con crema 16oz" enlazado → 409 con "Fresas con crema · 16 oz", y la UI lo muestra.
  - Eliminar un producto sin enlazar sigue funcionando igual (crearlo de prueba y borrarlo).

### T-09: Vista Menú, navegación y pestaña Categorías

- **Cubre**: RF-01; RNF-01; CA-01
- **Depende de**: T-02
- **Archivos**: `frontend/src/views/MenuView.vue` (nueva), `frontend/src/components/menu/CategoriasMenuPanel.vue` (nuevo), `frontend/src/router.js`, `frontend/src/App.vue`
- **Pasos**:
  1. Ruta `/menu` e ítem **Menú** (`mdi-silverware-fork-knife`) después de Clasificación.
  2. `MenuView` con las 5 pestañas y la pestaña en la URL (`?tab=`); las que aún no existen muestran "Próximamente" hasta su tarea.
  3. Panel de categorías: tarjetas con barra de color e ícono, crear y editar en diálogo con paleta de 10 colores y 16 íconos, ▲▼ para ordenar, desactivar y eliminar con el diálogo de 409.
- **Verificación**: CA-01 completo en 360 px, 768 px y 1280 px; sin scroll horizontal; objetivos táctiles ≥ 48 px (inspección en DevTools).

### T-10: Pestaña Opciones

- **Cubre**: RF-03, RF-08; CA-03
- **Depende de**: T-03, T-09
- **Archivos**: `frontend/src/components/menu/OpcionesMenuPanel.vue` (nuevo), `MenuView.vue`
- **Pasos**:
  1. Lista con chips por tipo, buscador y chip dulce/salada.
  2. Diálogo de crear y editar con tipo y sabor como botones grandes (`v-btn-toggle`). Interruptor "Se puede pedir como adición" (siempre activo y fijo para `ADICION`) que muestra un selector de producto filtrado por defecto a las líneas cuyo nombre contiene "Adicion", con "Ver todas las líneas", y el precio del producto (D-12).
  3. Desactivar y eliminar con el diálogo de 409.
- **Verificación**: crear 3 salsas, 2 toppings, 2 ingredientes y 2 adiciones en 360 px; cada una muestra si es dulce o salada; la adición muestra el precio de su producto.

### T-11: Pestaña Grupos

- **Cubre**: RF-04; CA-03
- **Depende de**: T-04, T-10
- **Archivos**: `frontend/src/components/menu/GruposOpcionesPanel.vue` (nuevo), `MenuView.vue`
- **Pasos**: tarjetas de grupo con su tipo y sus opciones como chips. Al editar, un diálogo con casillas filtradas según el tipo del grupo y ▲▼ para ordenar las elegidas.
- **Verificación**: armar "Salsas", "Toppings estándar", "Toppings premium", "Adiciones dulces" (con Nutella y los toppings que tengan producto) y "Adiciones saladas" en tablet; las adiciones puras no aparecen al editar "Salsas" y los toppings sin producto no aparecen al editar "Adiciones dulces".

### T-12: Pestaña Productos y productos simples

- **Cubre**: RF-02; CA-02 (lista); D-11
- **Depende de**: T-06, T-09
- **Archivos**: `frontend/src/components/menu/AgregarProductosSimplesDialog.vue` (nuevo), `MenuView.vue`
- **Pasos**:
  1. Chips por categoría y tarjetas con la barra de color, la cantidad de tamaños, "desde $X" y la marca "Incompleto".
  2. Menú ⋮ con Editar, Copiar (pide nombre), Desactivar y Eliminar; ▲▼ para ordenar dentro de la categoría.
  3. Diálogo "+ Simples": categoría, buscador de productos con casillas y botón fijo "Agregar N productos".
- **Verificación**: agregar las bebidas en lote en 360 px; copiar un producto y verlo como "Incompleto".

### T-13: Editor de producto del menú

- **Cubre**: RF-02, RF-05, RF-06, RF-07; RNF-01; CA-02, CA-04, CA-05, CA-06
- **Depende de**: T-05, T-11, T-12
- **Archivos**: `frontend/src/components/menu/ProductoMenuEditor.vue` (nuevo); si pasa de ~400 líneas, se parte en subcomponentes por sección dentro de `components/menu/`
- **Pasos**:
  1. Pantalla completa en `smAndDown`, con Guardar fijo arriba. Siempre carga el árbol con `GET :id` antes de editar.
  2. Secciones desplegables:
     - *Datos*.
     - *Tamaños*: nombre corto, buscador de producto, precio leído y ▲▼.
     - *Opciones a elegir*: grupos `SELECCION` con − / + para incluidas y mínimo, "Permitir repetir" y "Distinto por tamaño" con − / + por tamaño.
     - *Receta base*: ingredientes, interruptor "Se puede quitar" y ▲▼.
     - *Adiciones*: casillas de grupos `ADICIONES`.
  3. Validación en el cliente con las mismas reglas del design §6.1, mostrando los errores junto al campo, más los errores del 400 de la API.
- **Verificación**:
  - Configurar desde cero "Fresas con crema" (escenario 1 de la spec) y "Crepe hawaiano" (escenario 2) en una tablet (768 px) y en 360 px, sin teclado salvo los nombres.
  - Al reabrir, todo queda como se guardó.

### T-14: Vista previa y pestaña Agotados

- **Cubre**: RF-08, RF-10; RNF-01; CA-07, CA-11
- **Depende de**: T-07, T-13
- **Archivos**: `frontend/src/components/menu/VistaPreviaPasos.vue` (nuevo), `frontend/src/components/menu/AgotadosPanel.vue` (nuevo), `ProductoMenuEditor.vue`, `MenuView.vue`
- **Pasos**:
  1. Vista previa: con un selector de tamaño, la secuencia numerada de pasos que verá el vendedor ("Paso 3 de 5 · Salsas · elige 2"), leída de la carta con `incluirAgotados=1` y con los agotados tachados. Si el producto tiene cambios sin guardar, se avisa que la vista previa muestra lo guardado.
  2. Agotados: buscador, secciones por tipo y por tamaños con interruptores de 48 px, con guardado inmediato y un aviso breve.
- **Verificación**:
  - CA-07: marcar Kiwi agotado en tablet desde la vista Menú en 2 toques, y desde otra pantalla en 3 (tablet horizontal, menú lateral visible). Los dos productos que lo usan lo muestran tachado en la vista previa, y al desmarcarlo vuelve igual.
  - CA-11: la vista previa de Fresas con crema en 24 oz muestra "Salsas · elige 2".

### T-15: Carga inicial del menú

- **Cubre**: P-06; D-01 (productos de adición)
- **Depende de**: T-01 a T-07 (usa las mismas validaciones del backend) y la lista del usuario
- **Archivos**: `backend/scripts/cargar-menu-inicial.js` (nuevo), `backend/scripts/validate-menu-inicial.js` (nuevo), `backend/scripts/menu-inicial.json` (nuevo, a partir de la lista del usuario)
- **Pasos**:
  1. Pasar la lista del usuario al formato JSON del design §6.5 y revisarlo con el usuario.
  2. Script con simulación por defecto (resumen de lo que creará y de cada referencia que no encuentra), `--aplicar`, transacción única y marcador `MENU_INICIAL_V1_<idCompania>`.
  3. Si una opción trae `precio` y `linea` en vez de `producto`, el script crea el producto en esa línea, y se detiene si la línea no existe.
  4. Script de validación.
- **Verificación**, sobre la copia intacta:
  - La simulación no escribe nada (conteos iguales).
  - `--aplicar` crea lo esperado y una segunda ejecución se niega por el marcador.
  - `validate-menu-inicial.js` sale sin errores.
  - La carta muestra el menú completo.
  - Caja y ventas por línea de noviembre iguales a la referencia.

### T-16: Documentación

- **Depende de**: T-01 a T-15
- **Archivos**:
  - `sdd/data-model.md`: las 9 tablas, el diagrama, la brecha "Toma de pedidos personalizada" actualizada (la configuración ya existe; la venta la registra la 001), el 409 `EN_MENU` y el historial.
  - `CLAUDE.md`: el módulo Menú, `/api/menu/*`, la carta y los parámetros nuevos de `registrarCatalogo`.
  - `sdd/features/README.md` vía `npm run sdd:estado`.
- **Verificación**: los documentos reflejan lo construido.

## 3. Verificación final

| Criterio | Cómo se verifica | Dispositivo / ancho |
|---|---|---|
| CA-01 | Crear Fresas, Crepes de dulce, Crepes de sal, Burritos y Bebidas, reordenar y ver colores; eliminar una con productos → solo desactivar | celular 360 px |
| CA-02 | Fresas con crema con 9, 12, 16 y 24 oz enlazados y sus precios | tablet 768 px |
| CA-03 | Salsas creadas una vez y asignadas a dos productos; cada opción muestra dulce o salada | celular 360 px |
| CA-04 | Salsas 1 en 9, 12 y 16 oz y 2 en 24 oz, con incluidas, mínimo y máximo visibles por tamaño | tablet |
| CA-05 | Crepe hawaiano: jamón y piña removibles, queso fijo | celular 360 px |
| CA-06 | Crepe hawaiano solo con adiciones saladas; las dulces no se ofrecen | escritorio |
| CA-07 | Kiwi agotado en ≤ 3 toques desde tablet; desaparece en ambos productos; vuelve igual | tablet |
| CA-08 | Copia a Fresas con helado independiente del original | escritorio |
| CA-09 | Ventas, Productos, Caja y ventas por línea de noviembre iguales a la referencia tras toda la configuración y la carga inicial | escritorio |
| CA-10 | Configuración en la compañía 1 invisible en la compañía 2 (UI y `curl`) | escritorio |
| CA-11 | Vista previa de Fresas con crema y de Coca-Cola (sin pasos) | celular 360 px |

Además:

- [ ] Con la copia de prueba, el backend arranca dos veces sin errores.
- [ ] Los totales de `Caja` y de `Reportes` de noviembre no cambian.
- [ ] Sin errores en la consola del navegador ni en los logs del backend.
- [ ] `npm run build --prefix frontend` compila sin advertencias nuevas.

## 4. Despliegue

Según `deploy/GUIA-DESPLIEGUE.md`:

1. Integrar `feat/004-configuracion-de-productos-armables` en `feat/danielvaldes`; PR y merge a `main` cuando el usuario lo indique.
2. Backup de producción, aunque solo se crean tablas nuevas.
3. `railway up` desde `main` limpio.
4. Verificación posterior:
   - en `railway logs`, arranque sin errores;
   - la vista Menú vacía o con el menú;
   - Caja y ventas por línea de noviembre iguales al backup.
5. Carga inicial en producción: `--aplicar` del script, una vez validado en la copia. Antes, un backup específico.

**Plan de reversa**:
- Redeploy del despliegue anterior: las tablas nuevas quedan sin usar y no afectan al código anterior.
- Si la carga inicial dejó datos indeseados, restaurar el backup tomado antes de ejecutarla con `subir-bd.js`. Los productos de adición creados no tienen ventas, pero no se borran a mano (constitución §1).

## Historial

| Fecha | Cambio |
|---|---|
| 2026-11-28 | Borrador inicial |
| 2026-11-28 | Ajustes por D-12 (toppings y salsas como adiciones) en T-03, T-04, T-10, T-11 y T-15; preparación con el backup del día. Plan aprobado por el usuario. |
