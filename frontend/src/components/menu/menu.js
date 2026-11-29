// Utilidades compartidas de la configuracion del menu (feature 004).

export const TIPOS_OPCION = [
  { valor: 'TOPPING', titulo: 'Topping', plural: 'Toppings', icono: 'mdi-star-four-points-outline' },
  { valor: 'SALSA', titulo: 'Salsa', plural: 'Salsas', icono: 'mdi-water-outline' },
  { valor: 'INGREDIENTE', titulo: 'Ingrediente', plural: 'Ingredientes', icono: 'mdi-leaf' },
  { valor: 'ADICION', titulo: 'Adición', plural: 'Adiciones', icono: 'mdi-plus-circle-outline' }
];

export const SABORES = [
  { valor: 'DULCE', titulo: 'Dulce', color: 'pink' },
  { valor: 'SALADA', titulo: 'Salada', color: 'orange' }
];

export const TIPOS_GRUPO = [
  { valor: 'SELECCION', titulo: 'Opciones a elegir', detalle: 'Toppings, salsas o ingredientes incluidos en el precio, con cantidad por tamaño' },
  { valor: 'ADICIONES', titulo: 'Adiciones', detalle: 'Extras que se cobran aparte, cada uno con su precio' }
];

export const COLORES_CATEGORIA = [
  '#e91e63', '#f44336', '#ff9800', '#ffc107', '#8bc34a',
  '#4caf50', '#009688', '#2196f3', '#673ab7', '#795548'
];

export const ICONOS_CATEGORIA = [
  'mdi-fruit-cherries', 'mdi-fruit-watermelon', 'mdi-cupcake', 'mdi-cake-variant',
  'mdi-ice-cream', 'mdi-cookie', 'mdi-food', 'mdi-food-variant',
  'mdi-taco', 'mdi-hamburger', 'mdi-pizza', 'mdi-noodles',
  'mdi-cup', 'mdi-glass-cocktail', 'mdi-coffee', 'mdi-silverware-fork-knife'
];

export function tituloTipo(valor) {
  return TIPOS_OPCION.find((tipo) => tipo.valor === valor)?.titulo || valor;
}

export function tituloSabor(valor) {
  return SABORES.find((sabor) => sabor.valor === valor)?.titulo || valor;
}

export function colorSabor(valor) {
  return SABORES.find((sabor) => sabor.valor === valor)?.color || undefined;
}

export function moneda(valor) {
  if (valor === null || valor === undefined) return '—';
  return new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(valor);
}

// Mueve un elemento de un arreglo una posicion arriba (-1) o abajo (+1) y devuelve un arreglo nuevo.
export function mover(lista, indice, direccion) {
  const destino = indice + direccion;
  if (destino < 0 || destino >= lista.length) return lista;
  const copia = [...lista];
  [copia[indice], copia[destino]] = [copia[destino], copia[indice]];
  return copia;
}

// Lineas que se sugieren por defecto para enlazar adiciones (design 004 D-12).
export function esLineaDeAdiciones(nombre) {
  return /adici/i.test(nombre || '');
}
