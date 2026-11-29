---
feature: 001-toma-de-pedido-guiada
fase: implementation
estado: aprobado        # en-progreso | en-revision | aprobado
plan: ./plan.md         # debe estar aprobado
rama: feat/001-toma-de-pedido-guiada
iniciado: 2026-11-28
terminado: 2026-11-28
desplegado: 2026-11-28 1813334 (deployment Railway 9334f96f)  # fecha y commit desplegado en producción
---

# Implementación: Toma de pedido guiada

> Bitácora de la ejecución del `plan.md`. Se actualiza **mientras** se trabaja, no al final.

Entorno de prueba: backup de producción del 2026-11-28 16:54 copiado en `C:\pos-pruebas-001`, con el menú de ejemplo de la 004 cargado (`menu-inicial.ejemplo.json --aplicar`) y existencia 500 a Nutella y Tocineta. Copia intacta en `C:\pos-pruebas-001-intacta`. Backend de prueba en el puerto 3999 con `AUTH_SECRET` local y frontend Vite en el 5174.

## 1. Avance por tarea

| Tarea | Estado | Commit | Notas |
|---|---|---|---|
| T-01 Migración | hecha | `8b839c1` | |
| T-02 Validación y precio | hecha | `427a86f` | `resolverItemPedido`, `resumenItemPedido` |
| T-03 `POST /api/pedidos-guiados` | hecha | `427a86f` | Fecha con hora: ver desviación 3 |
| T-04 Leer/editar y bloqueo en Ventas | hecha | `427a86f` | |
| T-05 Detalle en Ventas y cocina (backend) | hecha | `427a86f`, `bc034f8` | Lista de ventas: ver desviación 2 |
| T-06 `pedidoGuiado.js` | hecha | `ef46b98` | |
| T-07 Menú y pasos | hecha | `ef46b98`, `bc034f8` | Ver desviaciones 1 y 5 |
| T-08 Pedido en curso | hecha | `ef46b98` | |
| T-09 Cobro y registro | hecha | `ef46b98`, `bc034f8` | Ver desviación 4 |
| T-10 Editar una venta guiada | hecha | `ef46b98`, `bc034f8` | |
| T-11 Ventas y cocina (frontend) | hecha | `bc034f8` | |
| T-12 Verificación integral | hecha | — | §3 |
| T-13 Documentación | hecha | (este commit) | |

## 2. Desviaciones del plan o del design

| Fecha | Qué cambió | Por qué | Documento actualizado |
|---|---|---|---|
| 2026-11-28 | 1. Los pasos (`PasoVariante`, `PasoSeleccion`, `PasoReceta`, `PasoAdiciones`, `PasoConfirmar`, `PasoProducto`) quedaron en un solo componente, `ArmadoProducto.vue` | Comparten encabezado, indicador, pie con precio y botones; separarlos repetía todo eso | design Historial |
| 2026-11-28 | 2. `GET /api/ventas/contado` no usaba `v.*`; se agregaron `origen` y `nombreLlamado` de forma explícita | El design suponía `v.*` | — |
| 2026-11-28 | 3. La `fecha` del pedido guiado guarda la hora actual, igual que la pantalla de Ventas (que envía fecha y hora) | Con solo el día (00:00:00), cocina ordenaba los pedidos guiados antes que pedidos más viejos del mismo día | — |
| 2026-11-28 | 4. Si hay cambio que entregar, la pantalla "Pedido registrado" no vuelve sola a los 4 s: espera a que el vendedor toque "Nuevo pedido" | Que el vendedor vea el valor del cambio; sin cambio vuelve sola a los 4 s (CA-14) | — |
| 2026-11-28 | 5. La transición entre pasos es una animación de entrada que no bloquea, en vez de `Transition mode="out-in"` | Con `out-in`, si la animación de salida no terminaba (pestaña en segundo plano o equipo lento), el paso nuevo quedaba en blanco. Encontrado en la prueba | — |

## 3. Evidencia de verificación

| Criterio | Resultado | Evidencia |
|---|---|---|
| CA-01 | ✅ | `/toma-pedido` muestra las categorías de la carta como tarjetas y, al tocar una, sus productos con "desde $…". Ventas registra y edita ventas normales igual (PUT de una venta normal → 200) |
| CA-02 | ✅ | Fresas con crema: Tamaño → Toppings estándar → Toppings premium → Salsas → Adiciones → Confirmar, "Paso N de 6" con indicador de puntos |
| CA-03 | ✅ | 24 oz: "Salsas 2 de 2"; Siguiente deshabilitado sin el mínimo; no deja elegir de más. API: mínimo → 400 "elige al menos 2"; tercera → 400 "se incluyen maximo 2" |
| CA-04 | ✅ | Kiwi agotado no aparece en la carta; si se agota mientras se arma, `POST` → 409 `CARTA_DESACTUALIZADA` con el índice y el mensaje |
| CA-05 | ✅ | Crepe: en Adiciones solo "Tocineta + $3.000"; en fresas solo las dulces (Nutella, Helado y los toppings y salsas con producto) |
| CA-06 | ✅ | 16 oz + Nutella ($3.000): $19.000; cantidad 2 → "$38.000 / 2 × $19.000" al instante |
| CA-07 | ✅ | 24 oz con Mora y Arequipe → volver a Tamaño desde Confirmar → 16 oz: Kiwi y Brownie se conservan; Salsas "2 de 1 · Sobra 1: quita una" y Siguiente deshabilitado; al quitar Arequipe, "1 de 1" |
| CA-08 | ✅ | Con 3 productos: duplicar ($63.000 → $67.000), quitar ($63.000), editar el crepe (abre en Confirmar con "Sin cebolla" y la nota; quitar Tocineta → $60.000). Tablet horizontal: panel lateral; 360 px: barra inferior "N · Ver pedido · $total · Cobrar" |
| CA-09 | ✅ | Sin pago, pago parcial y pago con cambio: `estadoPago`, `pago` y `cambio` idénticos a `POST /api/ventas/contado` del mismo valor. Desde la pantalla (360 px): Efectivo $5.000 + NU $3.000 → PAGADA y Caja `ventasCobradas` +$8.000 exactos |
| CA-10 | ✅ | Venta 685: detalle en Ventas con "Pedido guiado" (tamaño, opciones, Sin cebolla, + adiciones, nota) y en cocina agrupado con nombre de llamado "Carlos", "Sin cebolla" en rojo y "+ Tocineta" en verde |
| CA-11 | ✅ | Venta 687 con Nutella a $3.000; se cambió Nutella a $9.999 en Productos: la venta sigue con renglón $3.000 y total $20.000 (precio restaurado después) |
| CA-12 | ✅ | Ventas por línea del día: +$20.000 exactos; "Adiciones - Dulces" con filas "Nutella $3.000" y "Topping adicional · Durazno $1.000"; existencias: bajan el tamaño y las adiciones (Nutella 500→499, Topping adicional 469→468), las salsas incluidas no (Salsa Adicional sin cambio). Anular devuelve todo y borra items, renglones y pagos (`foreign_key_check` vacío) |
| CA-13 | ✅ | Nota "bien dorado" / "Uno sin queso extra" visible en el pedido en curso, el detalle de Ventas y cocina |
| CA-14 | ✅ | Tras registrar: "Pedido registrado #683", vuelta automática al menú vacío |
| CA-15 | ✅ parcial | Tablet 1024 × 768: pedido típico (fresas 16 oz con toppings y salsa + Coca-Cola, efectivo) en **12 toques** exactos. 360 px sin scroll horizontal (`scrollWidth` = 360) en menú, pasos y cobro. El tiempo < 30 s debe medirse en la tablet real del mostrador (el navegador de prueba corre en segundo plano) |
| CA-16 | ✅ | Coca-Cola se agrega con un toque ("Agregado: Coca cola 400 ml") |

Verificaciones generales:

- [x] Migración idempotente: doble arranque contra la copia y contra una base nueva; 644 ventas existentes con `origen = 'VENTAS'`; `integrity_check` ok y `foreign_key_check` vacío.
- [x] Pedido editado (PUT): existencias netas correctas, monto y estado recalculados, pagos intactos; bajar el total por debajo de lo pagado → 409 `REQUIERE_DEVOLUCION` sin cambios.
- [x] El pedido en curso sobrevive a recargar la página (`sessionStorage`).
- [x] Sin errores en la consola (solo la reconexión de Vite al reiniciar) ni en el backend.
- [x] `npm run build --prefix frontend` compila.

## 4. Documentación actualizada

- [x] `sdd/data-model.md` (`items_pedido`, columnas nuevas, diagrama, enumeración `origen` e historial)
- [x] `CLAUDE.md` (toma de pedido guiada)
- [x] `sdd/features/README.md`

## 5. Despliegue

| Paso | Hecho | Notas |
|---|---|---|
| Merge en `feat/danielvaldes` y fast-forward de `main` | ✅ | Sin PR, por indicación del usuario; `main` en `1813334` |
| Backup previo (obligatorio: altera `ventas_contado` y `productos_vendidos`) | ✅ | `dela-pos-2026-11-28-19-52-50.sqlite`, descargado desde Empresa con la sesión ya abierta en Chrome, a pedido del usuario. `integrity_check` ok, 644 ventas; la migración se probó dos veces sobre esa copia |
| `railway up` | ✅ | Deployment `9334f96f-d942-4d81-8be9-2aea67d84c6a`. Anterior, para reversa: `0ab4c159-8089-4862-a409-fe44d9b761d8` |
| Verificación en producción | ✅ | `/api/salud` ok, logs sin errores, rutas nuevas con 401 sin sesión; con la sesión: Ventas muestra las ventas hasta la 674 (igual que el backup) y Tomar pedido carga la categoría configurada por el usuario. No se registró ninguna venta en producción |

## 6. Pendientes y seguimiento

- Medir el tiempo del pedido típico (< 30 s) en la tablet real del mostrador.
- Dar existencia en Productos a los productos de adición antes de venderlos (los que crea la carga inicial nacen en 0).
- Fuera de esta feature: la barra superior de la app se corta en 360 px (ya anotado en la 004).
