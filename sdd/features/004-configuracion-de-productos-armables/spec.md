---
feature: 004-configuracion-de-productos-armables
fase: spec
estado: aprobado        # borrador | en-revision | aprobado
creado: 2026-11-28
aprobado: 2026-11-28    # fecha en que el usuario aprobó
---

# Spec: Configuración de productos armables (menú y ensambles)

> Describe **QUÉ** se necesita y **POR QUÉ**, desde el punto de vista de quien usa el POS. No menciones tablas, endpoints, componentes ni librerías; eso va en `design.md`.
>
> Esta feature es el **requisito previo** de la 001 (toma de pedido guiada): define qué se puede elegir en cada producto. La 001 solo muestra y registra esas elecciones. Se separó de la 001 porque juntas superaban ampliamente el tamaño recomendado de una feature (`sdd/README.md`, regla de tamaño).

## 1. Contexto y problema

Hoy un producto del POS es solo un nombre con precio y existencia. No existe en el sistema lo que el negocio sabe de memoria:

- Las **fresas con crema** se venden en varios tamaños de vaso; cada tamaño lleva un número fijo de toppings estándar, toppings premium y salsas (por ejemplo, el vaso de 24 oz lleva 2 salsas).
- Los **crepes de sal y los burritos** tienen una receta base de la que el cliente puede quitar ingredientes ("sin cebolla") y a la que puede sumar adiciones saladas con costo.
- Los **crepes de dulce y las fresas** admiten adiciones dulces con costo.
- Las **sodas y otras bebidas** casi no tienen opciones.

Como nada de esto está configurado, la personalización se escribe como nota libre o se vende como un producto aparte ("Topping adicional", "Salsa adicional"), sin control de cuántas opciones lleva cada tamaño ni de qué cuesta cada extra. Para que la toma de pedido guiada (001) pueda llevar al vendedor paso a paso, el sistema necesita conocer esta "receta comercial" de cada producto. Esa misma receta será, más adelante, la base para descontar insumos del inventario (fuera de alcance aquí).

Términos usados en esta spec:

| Término | Significado |
|---|---|
| **Categoría de menú** | Cómo se agrupan los productos en la pantalla de pedido: "Fresas", "Crepes de dulce", "Crepes de sal", "Burritos", "Sodas", "Bebidas". Es distinta de la **línea de producto** (feature 002), que es para reportes. |
| **Producto del menú** | Lo que el vendedor toca primero: "Fresas con crema", "Crepe hawaiano", "Burrito de pollo". |
| **Tamaño o variante** | Las presentaciones de un producto del menú con su propio precio: 9 oz, 12 oz, 16 oz, 24 oz. Un producto puede tener una sola variante. |
| **Opción** | Algo que se puede elegir o quitar: un ingrediente, un topping, una salsa o una adición. |
| **Grupo de opciones** | Conjunto de opciones del que se elige una cantidad: "Toppings estándar", "Toppings premium", "Salsas", "Adiciones dulces", "Adiciones saladas". |
| **Receta base** | Ingredientes que el producto trae por defecto y que el cliente puede quitar. |

## 2. Objetivo

Que el administrador pueda describir en el sistema, sin ayuda técnica y en pocos minutos por producto, cómo se arma cada producto del menú: categoría, tamaños con su precio, receta base, grupos de opciones con cuántas se incluyen por tamaño, y qué adiciones (dulces o saladas) admite con su precio. Con eso la toma de pedido guiada sabe qué preguntar y cuánto cobrar.

## 3. Usuarios y dispositivos

| Usuario | Qué hace con esta feature | Dispositivo principal |
|---|---|---|
| Dueños / administración | Crean categorías, opciones y grupos; arman la configuración de cada producto; marcan opciones agotadas | Computador o tablet (también celular) |
| Quien toma pedidos | Marca una opción como agotada durante el turno (por ejemplo, "se acabó el kiwi") | Tablet |

## 4. Escenarios de uso

1. **Configurar las fresas con crema**: como administrador creo el producto del menú "Fresas con crema" en la categoría "Fresas", le asocio los tamaños 9, 12, 16 y 24 oz con sus precios, y defino que cada tamaño incluye 1 topping estándar y 1 topping premium, y que las salsas incluidas son 1 en todos salvo en 24 oz, que son 2. Le permito las adiciones dulces.
2. **Configurar un crepe de sal**: creo "Crepe hawaiano" en "Crepes de sal" con su receta base (jamón, piña, queso), marco que el queso no se puede quitar y le permito las adiciones saladas.
3. **Catálogo de opciones**: creo una sola vez las salsas (arequipe, chocolate, leche condensada, mora…) y las uso en todos los productos que las lleven, sin volver a escribirlas.
4. **Producto parecido**: para configurar "Fresas con helado" copio la configuración de "Fresas con crema" y ajusto lo distinto.
5. **Se acabó un ingrediente**: en pleno turno marco "Kiwi" como agotado y deja de ofrecerse en todos los productos hasta que lo reactive.
6. **Producto simple**: una Coca-Cola no necesita configuración; basta con ponerla en la categoría "Bebidas" para que aparezca en el menú.

## 5. Requisitos funcionales

| ID | Requisito | Prioridad |
|---|---|---|
| RF-01 | **Categorías de menú**: crear, renombrar, ordenar, desactivar y eliminar (si no tienen productos). Cada categoría tiene un color o ícono para reconocerla en la pantalla táctil. | Debe |
| RF-02 | **Productos del menú**: crear un producto del menú dentro de una categoría, con nombre, orden de aparición, descripción corta opcional y estado activo. Se le asocian uno o más **tamaños o variantes**, cada uno con su nombre corto ("16 oz"). Es **un solo producto con variaciones** para el vendedor; por dentro, cada tamaño se enlaza con el producto que ya existe en Productos ("Fresas con crema 16oz"), del que toma su precio, existencia y línea (P-01). | Debe |
| RF-03 | **Catálogo de opciones** por compañía: cada opción tiene nombre, tipo (ingrediente, topping, salsa, adición), clasificación **dulce o salada** y estado activo. Las opciones incluidas (ingredientes, toppings, salsas) no se cobran. **Toda adición se cobra aparte con su propio precio** y se enlaza con un producto de una línea de adiciones (hoy "Adiciones - Dulces" y "Adiciones - Saladas"), de donde toma el precio (P-02, P-04). **Un topping, una salsa o un ingrediente también puede ofrecerse como adición**: por ejemplo, un vaso incluye 2 toppings y 1 salsa, y el cliente pide otro topping como adición; ese topping está incluido en un grupo y también se cobra en las adiciones. Cada opción indica si se puede pedir como adición y con qué producto (y precio) se cobra. Una opción se crea una vez y se reutiliza en muchos productos. | Debe |
| RF-04 | **Grupos de opciones**: agrupar opciones con un nombre ("Toppings premium") para asignarlas en bloque a los productos. | Debe |
| RF-05 | **Reglas por producto y tamaño**: para cada grupo asignado a un producto se define cuántas opciones se **incluyen** sin costo, el **mínimo** obligatorio y el **máximo** permitido, y si se puede repetir la misma opción. Estas cantidades pueden variar por tamaño (24 oz → 2 salsas). Lo que el cliente pida por encima de lo incluido se agrega como **adición** con su precio (P-02). | Debe |
| RF-06 | **Receta base**: indicar los ingredientes que el producto trae por defecto y, para cada uno, si el cliente lo puede quitar. Quitar un ingrediente no cambia el precio. | Debe |
| RF-07 | **Adiciones permitidas**: indicar qué grupos de adiciones admite cada producto (por ejemplo, solo dulces, solo saladas, ambas o ninguna). Cada adición elegida suma su precio. | Debe |
| RF-08 | **Agotado temporal**: marcar o desmarcar rápidamente una opción o un tamaño como agotado; mientras lo esté no se ofrece en la toma de pedido, sin perder la configuración. | Debe |
| RF-09 | **Copiar configuración** de un producto del menú a otro para ajustarla después. | Debería |
| RF-10 | **Vista previa**: desde la configuración de un producto, ver cómo se verán los pasos en la toma de pedido guiada. | Podría |

## 6. Requisitos no funcionales

| ID | Requisito |
|---|---|
| RNF-01 | Las pantallas de configuración funcionan con el dedo en celular desde 360 px, en tablet y en computador, sin scroll horizontal y con objetivos táctiles de al menos 48 px. Marcar un agotado (RF-08) se hace en máximo 3 toques. |
| RNF-02 | Todo es propio de cada compañía (categorías, productos del menú, opciones y grupos). |
| RNF-03 | La configuración no altera la pantalla de Ventas actual, ni los productos existentes, su precio, existencia o línea, ni ningún valor de Caja o Reportes. |
| RNF-04 | Cambiar la configuración (precios de adiciones, cantidades incluidas, receta) no modifica ventas ya registradas. |
| RNF-05 | La forma de describir la receta debe permitir, en una feature posterior, asociar a cada opción e ingrediente el insumo y la cantidad que consume, sin rehacer lo configurado aquí. |

## 7. Criterios de aceptación

| ID | Dado / Cuando / Entonces | Cubre |
|---|---|---|
| CA-01 | **Dado** que no hay categorías, **cuando** el administrador crea "Fresas", "Crepes de dulce", "Crepes de sal", "Burritos" y "Bebidas" y las reordena, **entonces** quedan en ese orden, cada una con su color. Una categoría con productos no se puede eliminar, solo desactivar. | RF-01 |
| CA-02 | **Dado** las categorías creadas, **cuando** crea "Fresas con crema" con tamaños 9, 12, 16 y 24 oz y sus precios, **entonces** el producto queda en "Fresas" con sus 4 tamaños y precios. | RF-02 |
| CA-03 | **Dado** el catálogo vacío, **cuando** crea las salsas una vez y las agrupa en "Salsas", **entonces** puede asignar ese grupo a varios productos sin volver a escribirlas, y cada opción muestra si es dulce o salada. | RF-03, RF-04 |
| CA-04 | **Dado** "Fresas con crema" con el grupo "Salsas", **cuando** define 1 salsa incluida en 9, 12 y 16 oz y 2 en 24 oz, **entonces** al abrir la vista del producto cada tamaño muestra su cantidad incluida, su mínimo y su máximo. | RF-05 |
| CA-05 | **Dado** "Crepe hawaiano" con receta jamón, piña y queso, **cuando** marca el queso como no removible, **entonces** la configuración muestra jamón y piña como removibles y el queso como fijo. | RF-06 |
| CA-06 | **Dado** "Crepe hawaiano" con solo adiciones saladas permitidas, **cuando** se revisa su configuración, **entonces** las adiciones dulces no aparecen como disponibles para ese producto. | RF-07 |
| CA-07 | **Dado** "Kiwi" activo en dos productos, **cuando** se marca como agotado desde una tablet, **entonces** queda agotado en ambos con a lo sumo 3 toques, y al desmarcarlo vuelve con la misma configuración. | RF-08, RNF-01 |
| CA-08 | **Dado** "Fresas con crema" configurado, **cuando** se copia a "Fresas con helado", **entonces** el nuevo producto tiene los mismos grupos, reglas y adiciones, y cambiarlo no afecta al original. | RF-09 |
| CA-09 | **Dado** toda la configuración anterior, **cuando** se revisan Ventas, Productos, Caja y Reportes, **entonces** muestran exactamente lo mismo que antes de configurar. | RNF-03 |
| CA-10 | **Dado** dos compañías, **cuando** se configura el menú en una, **entonces** la otra no ve sus categorías, productos ni opciones. | RNF-02 |
| CA-11 | **Dado** un producto configurado, **cuando** el administrador abre la vista previa, **entonces** ve la secuencia de pasos que verá el vendedor. | RF-10 |

## 8. Fuera de alcance

- **Descuento de insumos del inventario** por receta, costeo por receta y producción por lotes: queda para una feature posterior de "producción / ensambles conectados al inventario". Aquí solo se deja la base (RNF-05).
- La pantalla de toma de pedido y el registro de la venta: feature 001.
- Combos con precio especial (producto + bebida a precio reducido).
- Fotos de productos subidas por el usuario (ver P-05).
- Horarios o menús por franja del día.

## 9. Impacto esperado

- [x] Cambia o agrega información guardada: categorías de menú, productos del menú con tamaños, catálogo de opciones, grupos, reglas y recetas.
- [ ] Afecta dinero, caja, inventario o reportes: no en esta feature (lo afecta la 001 al vender).
- [x] Afecta pantallas existentes: solo agrega una entrada al menú de navegación para la nueva configuración.
- [x] Afecta reportes indirectamente: al vender (feature 001), cada adición cuenta como venta de su producto en la línea Adiciones, así que en ventas por línea aparece una fila por cada adición vendida (P-04).
- [x] Requiere migrar o completar datos existentes: hay que cargar el menú real (categorías, tamaños, opciones). Se hace con una carga inicial a partir de la lista del usuario (P-06); incluye crear como productos de la línea Adiciones las adiciones que aún no existan.

## 10. Preguntas abiertas

| # | Pregunta | Respuesta | Estado |
|---|---|---|---|
| P-01 | **Tamaños y productos actuales**: hoy cada tamaño, ¿es ya un producto separado en Productos (p. ej. "Fresas con crema 16 oz")? Propuesta: cada tamaño **es** un producto existente, para que siga descontando su existencia, conservando su precio y contando en su línea y en los reportes igual que hoy. Si no existen, se crean como productos. | Es el mismo producto con variaciones de tamaño. Como hoy cada tamaño ya existe como producto ("Fresas con crema 12 oz", "16oz", "24 Oz", "7onzas"), cada variante se enlaza con ese producto para conservar precio, existencia y reportes (2026-11-28). RF-02. | resuelta |
| P-02 | **Más opciones de las incluidas**: si un vaso de 16 oz incluye 1 salsa y el cliente pide 2, ¿se cobra la segunda (al precio de esa salsa o de "Salsa adicional") o simplemente no se permite y debe pedirse como adición? | Toda adición se cobra aparte con su propio precio: lo que exceda lo incluido se pide como adición ("Topping adicional", "Salsa adicional" o la adición específica) (2026-11-28). RF-03, RF-05. | resuelta |
| P-03 | **Toppings estándar y premium**: ¿un cliente puede cambiar un premium por un estándar (o al revés)? Propuesta: no; cada grupo tiene su propia cantidad. | No: toppings estándar, toppings premium y salsas son grupos separados, cada uno con su cantidad (2026-11-28). | resuelta |
| P-04 | **Adiciones en reportes por línea**: hoy "Topping adicional" y "Salsa adicional" son productos con línea propia. Propuesta: cada adición con precio se asocia a un producto existente, para que su dinero cuente en los reportes de ventas y de ventas por línea como hoy. ¿O el valor de la adición debe sumarse a la línea del producto principal? | Cada adición es un producto de la línea **Adiciones** (toppings, salsas y adiciones saladas, cada uno con su precio). En ventas por línea, Adiciones muestra una fila por cada adición vendida; el valor **no** se suma a la línea del producto principal (2026-11-28). | resuelta |
| P-05 | ¿Las tarjetas del menú llevan foto del producto, o bastan color, ícono y nombre? Las fotos implican subir y guardar imágenes. | Color, ícono y nombre; sin fotos en esta feature (2026-11-28). | resuelta |
| P-06 | ¿Prefieres cargar el menú inicial a mano desde las pantallas o que preparemos una carga inicial con la lista de productos, tamaños, toppings, salsas y adiciones que nos pases? | Carga inicial con un script a partir de la lista que entregue el usuario; las pantallas sirven para mantenerlo después (2026-11-28). | resuelta |
| P-07 | ¿Cualquier usuario puede configurar el menú y marcar agotados? Hoy los permisos no se aplican; restringirlo implicaría empezar a aplicarlos. | Cualquier usuario, igual que hoy; restringir permisos sería otra feature (2026-11-28). | resuelta |

## Historial

| Fecha | Cambio |
|---|---|
| 2026-11-28 | Borrador inicial, separado de la 001 a partir de la descripción del usuario: categorías de menú, tamaños, opciones dulces/saladas, grupos con cantidades por tamaño, receta base, adiciones y base para el inventario futuro. |
| 2026-11-28 | P-01 a P-04 resueltas: producto con variantes de tamaño enlazadas a los productos existentes; grupos estándar/premium/salsas separados; toda adición se cobra aparte y es un producto de la línea Adiciones, con una fila por adición en ventas por línea. |
| 2026-11-28 | Ajuste pedido por el usuario al aprobar el plan: toppings, salsas e ingredientes también pueden ser adiciones; la línea de adiciones no es fija (hoy hay "Adiciones - Dulces" y "Adiciones - Saladas"). Todo es configurable por producto. |
| 2026-11-28 | P-05 a P-07 resueltas: sin fotos, carga inicial con la lista del usuario, sin restricción de permisos. |
