// Validacion de la configuracion del menu (feature 004). Solo lee.
// Uso (desde backend/): node scripts/validate-menu-inicial.js [idCompania=1]

import { db } from '../src/db.js';

const idCompania = Number(process.argv[2] || 1);
const problemas = [];
const contar = (tabla) => db.prepare(`SELECT COUNT(*) AS n FROM ${tabla} WHERE idCompania = ?`).get(idCompania).n;

const conteos = Object.fromEntries([
  'categorias_menu', 'productos_menu', 'variantes_producto_menu', 'opciones_menu',
  'grupos_opciones', 'grupos_opciones_items', 'productos_menu_grupos', 'productos_menu_grupo_variantes', 'recetas_producto_menu'
].map((tabla) => [tabla, contar(tabla)]));

const marcador = db.prepare('SELECT valor FROM comun WHERE clave = ?').get(`MENU_INICIAL_V1_${idCompania}`);

for (const fila of db.prepare(`SELECT nombre FROM opciones_menu WHERE idCompania = ? AND tipo = 'ADICION' AND idProducto IS NULL`).all(idCompania)) {
  problemas.push(`La adicion "${fila.nombre}" no tiene producto`);
}
for (const fila of db.prepare(`
  SELECT g.nombre AS grupo, o.nombre AS opcion FROM grupos_opciones_items gi
  JOIN grupos_opciones g ON g.idGrupoOpciones = gi.idGrupoOpciones JOIN opciones_menu o ON o.idOpcion = gi.idOpcion
  WHERE gi.idCompania = ? AND g.tipo = 'ADICIONES' AND o.idProducto IS NULL
`).all(idCompania)) problemas.push(`"${fila.opcion}" esta en el grupo de adiciones "${fila.grupo}" sin producto`);
for (const fila of db.prepare(`
  SELECT g.nombre AS grupo, o.nombre AS opcion FROM grupos_opciones_items gi
  JOIN grupos_opciones g ON g.idGrupoOpciones = gi.idGrupoOpciones JOIN opciones_menu o ON o.idOpcion = gi.idOpcion
  WHERE gi.idCompania = ? AND g.tipo = 'SELECCION' AND o.tipo = 'ADICION'
`).all(idCompania)) problemas.push(`La adicion "${fila.opcion}" esta en el grupo de seleccion "${fila.grupo}"`);
for (const fila of db.prepare(`
  SELECT pm.nombre FROM productos_menu pm WHERE pm.idCompania = ?
    AND (NOT EXISTS (SELECT 1 FROM variantes_producto_menu v WHERE v.idProductoMenu = pm.idProductoMenu)
      OR EXISTS (SELECT 1 FROM variantes_producto_menu v WHERE v.idProductoMenu = pm.idProductoMenu AND v.idProducto IS NULL))
`).all(idCompania)) problemas.push(`"${fila.nombre}" esta incompleto (tamanos sin producto)`);
for (const fila of db.prepare(`
  SELECT pm.nombre, g.nombre AS grupo, pg.incluidas, pg.minimo FROM productos_menu_grupos pg
  JOIN productos_menu pm ON pm.idProductoMenu = pg.idProductoMenu JOIN grupos_opciones g ON g.idGrupoOpciones = pg.idGrupoOpciones
  WHERE pg.idCompania = ? AND g.tipo = 'SELECCION' AND (pg.incluidas < 1 OR pg.minimo > pg.incluidas)
`).all(idCompania)) problemas.push(`"${fila.nombre}" / "${fila.grupo}": incluidas ${fila.incluidas}, minimo ${fila.minimo}`);
for (const fila of db.prepare(`
  SELECT p.descripcion, l.nombre AS linea FROM opciones_menu o JOIN productos p ON p.idProducto = o.idProducto
  LEFT JOIN lineas_producto l ON l.idLineaProducto = p.idLineaProducto
  WHERE o.idCompania = ? AND o.tipo = 'ADICION' AND p.idLineaProducto IS NULL
`).all(idCompania)) problemas.push(`El producto de adicion "${fila.descripcion}" no tiene linea: no saldra en ventas por linea`);

console.log({ idCompania, marcador: marcador?.valor || null, ...conteos });
if (problemas.length) {
  console.log('Problemas:\n - ' + problemas.join('\n - '));
  process.exitCode = 1;
} else {
  console.log('Sin problemas.');
}
