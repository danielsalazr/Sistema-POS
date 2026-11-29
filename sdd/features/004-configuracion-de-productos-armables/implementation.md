---
feature: 004-configuracion-de-productos-armables
fase: implementation
estado: aprobado        # en-progreso | en-revision | aprobado
plan: ./plan.md         # debe estar aprobado
rama: feat/004-configuracion-de-productos-armables
iniciado: 2026-11-28
terminado: 2026-11-28
desplegado: 2026-11-28 f4c48ac (deployment Railway 0ab4c159)  # fecha y commit desplegado en producción
---

# Implementación: Configuración de productos armables (menú y ensambles)

> Bitácora de la ejecución del `plan.md`. Se actualiza **mientras** se trabaja, no al final.

Entorno de prueba: backup de producción del 2026-11-28 16:54 (`dela-pos-2026-11-28-16-54-32.sqlite`, `integrity_check` ok) copiado en `C:\pos-pruebas-004` (pruebas de API y pantallas) y `C:\pos-pruebas-004-carga` (carga inicial), con la copia intacta en `C:\pos-pruebas-004-intacta`. Backend de prueba en el puerto 3999 con `AUTH_SECRET` local (no el de producción) y frontend Vite en el 5174.

## 1. Avance por tarea

| Tarea | Estado | Commit | Notas |
|---|---|---|---|
| T-01 Tablas del menú | hecha | `7bf61f8` | 9 `CREATE TABLE IF NOT EXISTS` al final de `schema.sql`; solo un comentario en `db.js` |
| T-02 `registrarCatalogo` y categorías | hecha | `7bf61f8` | Ver desviación 1 |
| T-03 Opciones | hecha | `7bf61f8` | Incluye D-12 |
| T-04 Grupos | hecha | `7bf61f8` | |
| T-05 Productos del menú | hecha | `7bf61f8` | |
| T-06 Copiar, simples, orden, agotado de tamaños | hecha | `7bf61f8` | |
| T-07 Carta | hecha | `7bf61f8` | Ver desviación 3 |
| T-08 Protección de productos enlazados | hecha | `7bf61f8`, `f6da65e` | Backend 409 `EN_MENU` y mensaje en Productos |
| T-09 Vista Menú y Categorías | hecha | `f6da65e` | |
| T-10 Opciones | hecha | `f6da65e` | |
| T-11 Grupos | hecha | `f6da65e` | |
| T-12 Productos y simples | hecha | `f6da65e` | Ver desviación 4 |
| T-13 Editor de producto | hecha | `f6da65e` | |
| T-14 Vista previa y Agotados | hecha | `f6da65e` | |
| T-15 Carga inicial | hecha (script) | `f6da65e` | Falta el JSON con el menú real del usuario; probado con `menu-inicial.ejemplo.json` |
| T-16 Documentación | hecha | (este commit) | `data-model.md`, `CLAUDE.md`, design §4.3 y §6.4, índice |

## 2. Desviaciones del plan o del design

| Fecha | Qué cambió | Por qué | Documento actualizado |
|---|---|---|---|
| 2026-11-28 | 1. `registrarCatalogo` ganó también `filtros` (query), `validar` y `porDefecto`, además de `ordenarPor` y `columnasCalculadas` | Las opciones necesitan el filtro `?tipo=` y validaciones que miran el registro completo; las categorías nuevas toman el siguiente `orden`. Son opcionales: líneas, centros y tipos responden igual (verificado) | `CLAUDE.md` |
| 2026-11-28 | 2. Las tareas de backend (T-01 a T-08) quedaron en un commit y las de frontend y script (T-08 a T-15) en otro | El bloque del menú en `server.js` es una sola unidad; cada tarea se verificó por separado antes del commit (§3) | — |
| 2026-11-28 | 3. En la carta, los ingredientes de la receta se listan siempre con su marca `agotado`; `completo` solo mira que los tamaños estén enlazados | Cocina necesita la receta completa; "Incompleto" en la lista no debe confundirse con "Inactivo" | design §4.3 y §6.4 (Historial) |
| 2026-11-28 | 4. La pestaña Productos es su propio componente (`ProductosMenuPanel.vue`), y se agregaron `Contador.vue`, `ConfirmarEliminar.vue`, `menu.js` y `menu.css` en `components/menu/` | Mantener `MenuView.vue` pequeño y no repetir el diálogo de eliminar ni los botones − / + | — |
| 2026-11-28 | 5. El script de carga no reutiliza `validarArbolProductoMenu` (vive en `server.js`, que arranca el servidor al importarse); hace sus propias validaciones, corre en una transacción y lo respaldan los `CHECK`, `UNIQUE` y FK de las tablas y `validate-menu-inicial.js` | Evitar extraer un módulo nuevo (constitución §7) | — |

## 3. Evidencia de verificación

| Criterio | Resultado | Evidencia |
|---|---|---|
| CA-01 | ✅ | API: 5 categorías creadas, duplicado "fresas" → 409, color inválido → 400, reorden `[1,3,2,4,5]` aplicado, lista incompleta → 400, eliminar sin productos → 204, eliminar "Bebidas" con 3 productos → 409 `EN_USO`. UI: tarjetas con color, ícono y ▲▼ en 360 px |
| CA-02 | ✅ | "Fresas con crema" con 7, 12, 16 y 24 oz enlazados a los productos de fresas; el GET devuelve precios 7.000 / 14.000 / 16.000 / 20.000 desde Productos. Editor en 768 px muestra cada tamaño con su producto, precio y línea |
| CA-03 | ✅ | Salsas creadas una vez y agrupadas; grupo usado en dos productos; cada opción muestra Dulce/Salada. Salsa y adición "Arequipe" conviven; adición pura en "Salsas" → 400 |
| CA-04 | ✅ | Salsas incluye 1 / mínimo 1 con excepción 24 oz = 2 / 2; en el editor (768 px) se subió 16 oz a 2 con el botón +, se guardó y la API devolvió `excepciones: [{16 oz: 2/1}, {24 oz: 2/2}]`. Vista previa: 16 oz "elige hasta 2 (mínimo 1)", 24 oz "elige 2" |
| CA-05 | ✅ | "Crepe Colombiano" con jamón y piña removibles y queso fijo; desde el editor en 360 px se agregó Cebolla (removible) y se guardó |
| CA-06 | ✅ | El crepe solo tiene "Adiciones saladas"; la carta de la copia cargada muestra Tocineta $3.000 en crepe y burrito, y las dulces solo en fresas |
| CA-07 | ✅ | Kiwi agotado: desaparece de todos los productos en la carta (0 apariciones) y con `incluirAgotados=1` aparece marcado. En 360 px, desde la vista Menú: pestaña Agotados + interruptor = 2 toques; tocar la fila también alterna. Al desmarcar vuelve igual |
| CA-08 | ✅ | Copia "Fresas con helado": mismos grupos, regla 24 oz mapeada al nuevo tamaño, tamaños sin producto y `completo: false`; el original quedó intacto; la copia se guarda tal cual, pero un tamaño nuevo sin producto → 400 |
| CA-09 | ✅ | Tras toda la configuración y tras la carga inicial: `/caja/resumen` y `/reportes/ventas-por-linea` de noviembre iguales a la referencia; 31 productos y `SUM(existencia)` 16.593 sin cambios (la carga solo agregó 2 productos de adición con existencia 0) |
| CA-10 | ✅ | Con `x-compania-id: 2`: categorías vacías y crear un producto con la categoría 1 → 400 "Elige una categoria de esta compania" |
| CA-11 | ✅ | Vista previa de Fresas con crema (6 pasos con tamaño, toppings, salsas, adiciones y confirmar) y Coca-Cola `simple: true` (se agrega con un toque) |

Verificaciones generales:

- [x] Migración idempotente: el backend arrancó dos veces contra la copia de producción y contra una base vacía; `integrity_check` ok.
- [x] `Caja` y `Reportes` de noviembre iguales antes y después (comparación de JSON).
- [x] Probado en celular (360 px), tablet (768 px) y escritorio. Sin scroll horizontal en el contenido (`scrollWidth` = 360).
- [x] Sin errores ni advertencias en la consola del navegador; backend sin errores.
- [x] `npm run build --prefix frontend` compila. El aviso de tamaño del bundle ya existía (Vuetify completo).
- [x] Carga inicial: simulación sin escribir, `--aplicar` crea 6 categorías, 12 opciones, 5 grupos, 5 productos del menú y 2 productos de adición (Nutella en "Adiciones - Dulces", Tocineta en "Adiciones - Saladas", códigos 01450 y 01451); segunda ejecución rechazada por el marcador; JSON con errores → no escribe nada y sale con código 1; `validate-menu-inicial.js` sin problemas.
- [x] `DELETE /api/productos/22` (enlazado) → 409 `EN_MENU` "Fresas con crema · 16 oz"; un producto sin enlazar se elimina igual que antes.

Problemas encontrados y corregidos durante la verificación: el selector de tipo se cortaba en 360 px (altura fija de Vuetify), la fila de la receta se descuadraba en 360 px, el buscador de ingredientes no se cerraba al elegir, y la vista previa avisaba "cambios sin guardar" justo después de guardar.

## 4. Documentación actualizada

- [x] `sdd/data-model.md` (tablas, diagrama, brecha e historial)
- [x] `CLAUDE.md` (módulo Menú, `/api/menu/*`, carta, parámetros de `registrarCatalogo`, script de carga)
- [x] `sdd/features/README.md` (`npm run sdd:estado`)

## 5. Despliegue

| Paso | Hecho | Notas |
|---|---|---|
| Integrar en `feat/danielvaldes` | ✅ | Merge `ed36e7a`; implementación aprobada por el usuario el 2026-11-28 |
| PR / merge a `main` | ✅ | Sin PR por indicación del usuario: fast-forward de `main` a `f4c48ac` y push |
| Backup previo descargado | ✅ | El usuario confirmó tener backup (`dela-pos-2026-11-28-16-54-32.sqlite`) |
| `railway up` | ✅ | Deployment `0ab4c159-8089-4862-a409-fe44d9b761d8` desde `main` limpio. Anterior, para reversa: `49b56b7e-52ee-4bed-8004-7c6940f30882` |
| Carga inicial en producción (`--aplicar`) | | Con el JSON del menú real, probado antes en una copia |
| Verificación en producción | ✅ parcial | `/api/salud` ok, logs sin errores, `/menu` carga y `/api/menu/carta` exige sesión (401). Falta que el usuario entre y confirme ventas recientes y la pantalla Menú |

## 6. Pendientes y seguimiento

- **Menú real**: falta la lista del usuario para armar `backend/scripts/menu-inicial.json` (formato en `menu-inicial.ejemplo.json`). Para cada adición que todavía no exista como producto, indicar precio y línea.
- **Feature 001**: debe guardar en la venta el nombre de la opción junto al producto cobrado ("Topping adicional · Kiwi"), porque varias opciones pueden compartir producto (D-12), y ofrecer un acceso directo a Agotados desde la toma de pedido.
- Fuera de esta feature: en 360 px la barra superior de la app (selector de compañía, usuario y salir) se sale del ancho y el botón de salir queda cortado. Ya pasaba antes de la 004.
