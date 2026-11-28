---
feature: 001-toma-de-pedido-guiada
fase: spec
estado: aprobado        # borrador | en-revision | aprobado
creado: 2026-11-22
aprobado: 2026-11-28    # fecha en que el usuario aprobó
depende_de: 004-configuracion-de-productos-armables
---

# Spec: Toma de pedido guiada

> Describe **QUÉ** se necesita y **POR QUÉ**, desde el punto de vista de quien usa el POS. No menciones tablas, endpoints, componentes ni librerías; eso va en `design.md`.
>
> **Depende de la feature 004** (configuración de productos armables), que define categorías, tamaños, opciones, grupos, recetas y adiciones. Esta feature solo las muestra paso a paso y registra lo elegido en la venta. Los términos (categoría de menú, producto del menú, tamaño, opción, grupo, receta base) están definidos en la spec 004.

## 1. Contexto y problema

Hoy el pedido se toma en la pantalla de Ventas: se busca el producto, se agrega al carrito y la personalización (ingredientes, salsas, toppings, adiciones) se escribe como nota libre o se agrega como un producto aparte. Con el dedo, en una tablet o un celular, esa pantalla resulta saturada, y quien atiende puede olvidar preguntar el tamaño, cuántas salsas lleva el vaso o si el cliente quiere adiciones. El negocio va a poner una **tablet en el mostrador** para registrar cada venta en el momento.

La pantalla de Ventas actual funciona y se sigue usando para ventas rápidas, ediciones y consultas: **no se toca**. Lo que se necesita es una pantalla **nueva y aparte**, al estilo de los quioscos de comida rápida, que lleve al vendedor producto por producto: elegir el producto, el tamaño, los toppings y salsas, quitar ingredientes, sumar adiciones dulces o saladas, y cobrar.

## 2. Objetivo

Que el vendedor registre un pedido completo y bien detallado en pocos toques, con una sola decisión por pantalla, sin escribir notas y sin olvidar opciones. Meta medible: un pedido típico (un vaso de fresas de 16 oz con sus toppings y salsa, más una bebida, pagado en efectivo) se registra en una tablet en **menos de 30 segundos** y con **no más de 12 toques**.

## 3. Usuarios y dispositivos

| Usuario | Qué hace con esta feature | Dispositivo principal |
|---|---|---|
| Quien toma pedidos (vendedor/cajero) | Arma el pedido del cliente paso a paso, cobra y lo envía a cocina | Tablet en el mostrador (horizontal o vertical); también celular y computador |
| Cocina | Ve cada producto con su tamaño, opciones, ingredientes quitados y adiciones | Pantalla de pedidos |
| Dueños / administración | Consultan las ventas con su detalle | Cualquiera |

## 4. Escenarios de uso

1. **Fresas personalizadas**: el cliente pide fresas. El vendedor toca la categoría "Fresas" → "Fresas con crema" → elige "24 oz" → elige 1 topping estándar y 1 premium → elige 2 salsas (el sistema ya sabe que el 24 oz lleva 2) → en adiciones toca "Adiciones dulces" y suma "Nutella" → "Agregar al pedido".
2. **Crepe de sal sin cebolla**: toca "Crepes de sal" → "Crepe hawaiano" (único tamaño, se salta ese paso) → en ingredientes quita la cebolla → en adiciones, que solo muestra las saladas, suma "Tocineta" → "Agregar".
3. **Producto simple**: toca "Bebidas" → "Coca-Cola" y queda agregada de inmediato, sin pasos.
4. **Varios productos y cantidad**: el cliente quiere 2 fresas iguales; el vendedor sube la cantidad a 2 antes de agregar. Luego agrega un burrito y una soda.
5. **Corrección**: en el paso de salsas se da cuenta de que el tamaño era 16 oz; vuelve al paso de tamaño, lo cambia y el sistema ajusta cuántas salsas permite, conservando lo que siga siendo válido. Desde el resumen edita el burrito ya agregado.
6. **Cobro**: en el resumen ve todos los productos con su detalle y el total, elige el medio de pago (o varios, o ninguno si paga después) y registra. El pedido aparece en la pantalla de cocina y la pantalla queda lista para el siguiente cliente.
7. **Algo agotado**: el kiwi está marcado como agotado y no aparece entre los toppings.

## 5. Requisitos funcionales

| ID | Requisito | Prioridad |
|---|---|---|
| RF-01 | Existe una **pantalla nueva y aparte** de toma de pedido guiada, con su propia entrada en el menú. La pantalla de Ventas actual no cambia su forma de trabajar. | Debe |
| RF-02 | **Menú visual**: el primer paso muestra las categorías de menú activas como tarjetas grandes y, al tocar una, sus productos del menú (con nombre, precio desde y color o ícono). | Debe |
| RF-03 | **Flujo por pasos según la configuración** del producto: tamaño → grupos de opciones (toppings, salsas…) → ingredientes de la receta base (quitar) → adiciones → confirmar. Los pasos que no aplican al producto se saltan, y un producto sin configuración se agrega al pedido con un solo toque. | Debe |
| RF-04 | En cada grupo de opciones se ve cuántas se incluyen y cuántas lleva elegidas ("Salsas 1 de 2"); no se puede avanzar sin el mínimo ni superar el máximo, y las cantidades se ajustan al tamaño elegido. Las opciones y tamaños agotados no se ofrecen. | Debe |
| RF-05 | **Adiciones segmentadas** en dulces y saladas, mostrando solo las que el producto permite, cada una con su precio. | Debe |
| RF-06 | El **precio del producto se actualiza en vivo** mientras se arma (tamaño + adiciones + opciones con costo), y se puede indicar la **cantidad** de unidades iguales antes de agregarlo. | Debe |
| RF-07 | Se puede **volver** a cualquier paso anterior del producto sin perder lo elegido; si cambiar el tamaño invalida alguna elección, el sistema lo indica en vez de borrarla en silencio. | Debe |
| RF-08 | **Pedido en curso siempre visible** (panel lateral en tablet horizontal y computador, barra inferior con total en celular). Desde él se puede editar, duplicar o quitar cada producto, y agregar más. | Debe |
| RF-09 | **Resumen y cobro**: antes de registrar se ve el pedido completo con el detalle de cada producto y el total. El cobro funciona como hoy: cliente (Mostrador por defecto), medios de pago múltiples o ningún pago, y el estado de pago se calcula igual. Se puede escribir un **nombre de llamado** opcional, que se muestra en cocina junto al número de pedido. | Debe |
| RF-10 | La venta registrada guarda, por producto, el **tamaño, las opciones elegidas, los ingredientes quitados y las adiciones con su precio en ese momento**. Se ve en el detalle de la venta, en la pantalla de Ventas actual y en la pantalla de pedidos de cocina, de forma legible ("24 oz · Salsas: mora, arequipe · Sin cebolla · + Nutella"). Desde la pantalla de Ventas una venta guiada se puede ver, anular y recibir pagos; para cambiar sus productos u opciones se abre en la pantalla guiada. | Debe |
| RF-11 | **Nota libre** opcional por producto para lo que no esté configurado. | Debería |
| RF-12 | Tras registrar, la pantalla vuelve sola al inicio, lista para el siguiente cliente, mostrando una confirmación breve con el número de pedido. | Debe |

## 6. Requisitos no funcionales

| ID | Requisito |
|---|---|
| RNF-01 | Diseñada para touch: tablet como dispositivo principal (vertical y horizontal), y también celular desde 360 px y computador. Botones y tarjetas de al menos 48 px, bien separados; nada depende del hover ni del teclado. |
| RNF-02 | **Una decisión por pantalla**, sin formularios largos ni diálogos con muchos campos, y sin scroll horizontal. Aspecto moderno y limpio: tarjetas grandes, poco texto, colores de categoría, transición clara entre pasos e indicador de en qué paso va. |
| RNF-03 | Las ventas existentes, la pantalla de Ventas, los reportes (incluidos ventas por línea y resultado por centro) y la caja siguen funcionando y mostrando los mismos valores. Una venta guiada cuenta en todos ellos igual que una venta normal del mismo valor. Cada adición cuenta como venta de su producto en la línea **Adiciones**, así que en ventas por línea aparece una fila por cada adición vendida, y el producto principal cuenta en su línea por el valor de su tamaño. |
| RNF-04 | La existencia de los productos se descuenta igual que hoy por cada producto vendido; los ingredientes y opciones **no** descuentan inventario en esta feature. |
| RNF-05 | Cambiar después la configuración del menú (precios, recetas, opciones) no altera las ventas ya registradas: guardan una copia de lo elegido. |
| RNF-06 | Respuesta inmediata al tocar (sin esperas visibles entre pasos de un mismo producto) en una tablet de gama media con conexión normal. |
| RNF-07 | Multiempresa: el menú y las ventas son los de la compañía activa. |

## 7. Criterios de aceptación

| ID | Dado / Cuando / Entonces | Cubre |
|---|---|---|
| CA-01 | **Dado** el menú configurado, **cuando** el vendedor abre la toma de pedido guiada, **entonces** ve las categorías como tarjetas y, al tocar una, sus productos; la pantalla de Ventas actual sigue igual que antes. | RF-01, RF-02 |
| CA-02 | **Dado** "Fresas con crema" configurado, **cuando** se agrega en una tablet, **entonces** recorre tamaño → toppings → salsas → adiciones → confirmar, cada uno en su propia pantalla con indicador de paso. | RF-03, RNF-02 |
| CA-03 | **Dado** el tamaño 24 oz, **cuando** se llega a salsas, **entonces** se ve "Salsas 0 de 2", no se puede pasar sin el mínimo ni elegir una tercera; con 16 oz el límite es 1. | RF-04 |
| CA-04 | **Dado** "Kiwi" agotado, **cuando** se eligen toppings, **entonces** el kiwi no se ofrece. | RF-04 |
| CA-05 | **Dado** "Crepe hawaiano", **cuando** se llega a adiciones, **entonces** solo aparecen las saladas con su precio; en fresas solo las dulces (según lo configurado). | RF-05 |
| CA-06 | **Dado** fresas de 16 oz con una adición de 3.000, **cuando** se sube la cantidad a 2, **entonces** el precio mostrado es (precio 16 oz + 3.000) × 2 y se actualiza al instante. | RF-06 |
| CA-07 | **Dado** que se eligieron toppings y salsas, **cuando** se vuelve al paso de tamaño y se cambia de 24 a 16 oz, **entonces** los toppings siguen elegidos y el sistema avisa que sobra una salsa para que el vendedor decida cuál quitar. | RF-07 |
| CA-08 | **Dado** un pedido con 3 productos, **cuando** el vendedor edita uno desde el pedido en curso, **entonces** vuelve a sus pasos con lo elegido; también puede duplicarlo o quitarlo, y el total se recalcula. En celular el total se ve en la barra inferior y en tablet horizontal en el panel lateral. | RF-08 |
| CA-09 | **Dado** un pedido de 2 productos personalizados, **cuando** se cobra con dos medios de pago o sin pago, **entonces** la venta se registra con el mismo estado de pago y los mismos efectos en caja que una venta de la pantalla actual por el mismo valor. | RF-09, RNF-03 |
| CA-10 | **Dado** un pedido registrado, **cuando** se abre en la pantalla de Ventas actual y en la pantalla de pedidos de cocina, **entonces** cada producto muestra su tamaño, opciones, ingredientes quitados y adiciones. | RF-10 |
| CA-11 | **Dado** una venta guiada registrada, **cuando** después se cambia el precio de una adición en la configuración, **entonces** la venta conserva el precio y el detalle con que se registró. | RNF-05 |
| CA-12 | **Dado** un pedido registrado, **cuando** se consultan existencias, ventas por ítem, ventas por línea y caja, **entonces** reflejan la venta igual que una venta normal, y ningún ingrediente cambió de existencia. | RNF-03, RNF-04 |
| CA-13 | **Dado** un producto con algo no configurado, **cuando** el vendedor escribe una nota, **entonces** la nota aparece en cocina y en el detalle de la venta. | RF-11 |
| CA-14 | **Dado** que se registró un pedido, **cuando** termina el registro, **entonces** se muestra el número de pedido y la pantalla vuelve sola al menú inicial con el pedido vacío. | RF-12 |
| CA-15 | **Dado** una tablet y un celular de 360 px, **cuando** se toma el pedido típico del objetivo, **entonces** no hay scroll horizontal, todos los botones se tocan con el dedo y en la tablet se completa en menos de 30 s y 12 toques. | RNF-01, RNF-02, RNF-06 |
| CA-16 | **Dado** "Coca-Cola" sin configuración, **cuando** se toca en el menú, **entonces** se agrega al pedido sin pasos intermedios. | RF-03 |

## 8. Fuera de alcance

- Configurar el menú, las opciones y las recetas: feature 004.
- **Autoservicio** del cliente final en un quiosco (sin vendedor): el flujo lo usa el personal. El diseño no debe impedirlo más adelante.
- Descuento de insumos del inventario por receta: feature posterior de producción/ensambles.
- Cambios a la pantalla de Ventas actual, más allá de **mostrar** el detalle de las ventas guiadas (RF-10).
- Combos con precio especial, descuentos y propinas.
- Impresión de tickets y comandas con el nuevo detalle (P-11): la impresión está deshabilitada en la nube.
- Sugerencias de venta cruzada al terminar un producto ("¿Le agrega una bebida?") (P-13).

## 9. Impacto esperado

- [x] Cambia o agrega información guardada: el detalle de opciones, ingredientes quitados y adiciones de cada producto vendido.
- [x] Afecta dinero, caja, inventario o reportes: las adiciones suman al valor de la venta; la caja y los reportes deben reflejarlo igual que una venta normal (RNF-03).
- [x] Afecta pantallas existentes: Ventas y Pantalla de pedidos solo para **mostrar** el detalle; nueva entrada de menú.
- [ ] Requiere migrar o completar datos existentes: no; las ventas actuales quedan como están.

## 10. Preguntas abiertas

| # | Pregunta | Respuesta | Estado |
|---|---|---|---|
| P-01 | ¿El primer paso agrupa por categorías? | Sí: categorías de menú (Fresas, Crepes de dulce, Crepes de sal, Burritos, Sodas, Bebidas), definidas en la 004 (2026-11-28). | resuelta |
| P-02 | Ingredientes: ¿se quitan de una receta base, se eligen de una lista, o ambas? | Ambas: se eligen toppings y salsas con cantidad según el tamaño, y se quitan ingredientes de la receta base (2026-11-28). | resuelta |
| P-03 | ¿Los ingredientes tienen precio, o solo las adiciones? | Las opciones incluidas no se cobran; las adiciones sí. El cobro de opciones por encima de lo incluido queda en la 004, P-02. | resuelta |
| P-04 | ¿Hay otros pasos además de ingredientes y adiciones? | Sí: tamaño o variante (2026-11-28). | resuelta |
| P-05 | ¿Ingredientes y adiciones descuentan inventario? | No en este alcance; luego se conectará con una feature de producción/ensambles (2026-11-28). | resuelta |
| P-06 | ¿Todos los productos pasan por el flujo? | Solo los configurados; los demás se agregan con un toque (RF-03). Propuesta a confirmar. | resuelta |
| P-07 | ¿Quién y dónde configura ingredientes y adiciones? | En un módulo aparte: feature 004 (2026-11-28). | resuelta |
| P-08 | ¿Reemplaza la pantalla de Ventas o convive? | Convive: pantalla nueva sin tocar la actual (2026-11-28). | resuelta |
| P-09 | ¿El cobro al final sigue igual que hoy (pago opcional, varios medios, cliente Mostrador por defecto)? Propuesta: sí. | Sí, igual que hoy (2026-11-28). RF-09. | resuelta |
| P-10 | **Editar una venta guiada desde la pantalla de Ventas actual**: propuesta: allí se puede ver su detalle, anularla y registrar pagos, pero para cambiar productos u opciones se abre en la pantalla guiada (para no perder el detalle). ¿De acuerdo? | Sí: en Ventas solo ver, anular y registrar pagos; la edición se hace en la pantalla guiada (2026-11-28). RF-10. | resuelta |
| P-11 | ¿La comanda y el ticket impresos deben llevar el nuevo detalle en esta feature? Hoy la impresión está deshabilitada en la nube. | No en esta feature; queda fuera de alcance (2026-11-28). | resuelta |
| P-12 | ¿Se pide un **nombre o número de llamado** para el cliente (para entregar el pedido), o basta el número de pedido? | Nombre de llamado opcional en el resumen; si no se escribe, basta el número de pedido (2026-11-28). RF-09. | resuelta |
| P-13 | ¿Hace falta un paso de **sugerencia** al final de cada producto ("¿Le agrega una bebida?"), o basta con volver al menú? | No: al agregar un producto se vuelve al menú. Fuera de alcance (2026-11-28). | resuelta |

## Historial

| Fecha | Cambio |
|---|---|
| 2026-11-22 | Borrador inicial a partir de la descripción del usuario |
| 2026-11-24 | Pausada para priorizar líneas de producto (002) y centros de costo (003) |
| 2026-11-28 | Se retoma. Se separa la configuración del menú en la feature 004. Se incorporan tamaños, cantidades de toppings y salsas por tamaño, adiciones dulces y saladas, pantalla aparte que no toca Ventas, tablet en mostrador, pedido en curso visible, cobro y meta de tiempo. Preguntas P-01 a P-08 resueltas; nuevas P-09 a P-13. |
| 2026-11-28 | RNF-03: las adiciones cuentan en la línea Adiciones, una fila por adición (de la respuesta a 004 P-04). |
| 2026-11-28 | P-09 a P-13 resueltas: cobro igual que hoy, edición solo desde la pantalla guiada, nombre de llamado opcional, sin impresión ni sugerencias en esta feature. |
