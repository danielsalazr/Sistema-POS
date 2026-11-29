// Carga inicial del menu (feature 004, design §6.5).
//
// Uso (desde backend/):
//   node scripts/cargar-menu-inicial.js <archivo.json> [idCompania=1]            -> simulacion, no escribe
//   node scripts/cargar-menu-inicial.js <archivo.json> [idCompania=1] --aplicar  -> escribe (una sola vez)
//
// Formato del JSON: ver scripts/menu-inicial.ejemplo.json. Las referencias son por nombre:
//   - productos por su descripcion en Productos (sin distinguir mayusculas ni espacios de mas);
//   - opciones, grupos y categorias por su nombre.
// Una opcion que se cobra como adicion trae "producto" (existente) o "precio" + "linea" para crear
// el producto en esa linea. Lo que ya existe se reutiliza y se informa; nada se borra ni se modifica.
// Todo corre en una transaccion: si hay errores, no se escribe nada.

import fs from 'node:fs';
import { db } from '../src/db.js';
import { nowSql } from '../src/utils.js';

const args = process.argv.slice(2);
const aplicar = args.includes('--aplicar');
const [archivo, companiaArg] = args.filter((arg) => arg !== '--aplicar');
if (!archivo) {
  console.error('Uso: node scripts/cargar-menu-inicial.js <archivo.json> [idCompania] [--aplicar]');
  process.exit(1);
}
const idCompania = Number(companiaArg || 1);
const marcador = `MENU_INICIAL_V1_${idCompania}`;

const previo = db.prepare('SELECT valor FROM comun WHERE clave = ?').get(marcador);
if (previo && aplicar) {
  console.log(`La carga inicial ya se ejecuto para la compania ${idCompania}: ${previo.valor}`);
  process.exit(0);
}

const menu = JSON.parse(fs.readFileSync(archivo, 'utf8'));
const TIPOS_OPCION = ['INGREDIENTE', 'TOPPING', 'SALSA', 'ADICION'];
const SABORES = ['DULCE', 'SALADA'];
const TIPOS_GRUPO = ['SELECCION', 'ADICIONES'];
const normalizar = (texto) => String(texto ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

const errores = [];
const avisos = [];
const resumen = {
  categoriasCreadas: 0, categoriasExistentes: 0,
  productosAdicionCreados: 0,
  opcionesCreadas: 0, opcionesExistentes: 0,
  gruposCreados: 0, gruposExistentes: 0,
  productosMenuCreados: 0, productosMenuExistentes: 0
};

function siguienteCodigoProducto() {
  const codigos = db.prepare('SELECT idProducto, codigoBarras FROM productos WHERE idCompania = ?').all(idCompania);
  let candidato = null;
  for (const producto of codigos) {
    const match = String(producto.codigoBarras || '').trim().match(/^(.*?)(\d+)$/);
    if (!match) continue;
    const numero = Number(match[2]);
    if (!candidato || numero > candidato.numero) candidato = { prefijo: match[1], numero, ancho: match[2].length };
  }
  let numero = candidato ? candidato.numero + 1 : codigos.reduce((max, producto) => Math.max(max, producto.idProducto), 0) + 1;
  // codigoBarras es UNIQUE global: se avanza hasta encontrar uno libre.
  const ocupado = db.prepare('SELECT 1 FROM productos WHERE codigoBarras = ?');
  const formar = (valor) => (candidato ? `${candidato.prefijo}${String(valor).padStart(candidato.ancho, '0')}` : String(valor));
  while (ocupado.get(formar(numero))) numero += 1;
  return formar(numero);
}

const productos = db.prepare('SELECT idProducto, descripcion, precioVenta FROM productos WHERE idCompania = ?').all(idCompania);
function buscarProducto(descripcion, contexto) {
  const encontrados = productos.filter((producto) => normalizar(producto.descripcion) === normalizar(descripcion));
  if (encontrados.length === 1) return encontrados[0];
  errores.push(encontrados.length
    ? `${contexto}: hay ${encontrados.length} productos llamados "${descripcion}"`
    : `${contexto}: no existe el producto "${descripcion}"`);
  return null;
}

function ejecutar() {
  // --- Categorias ---
  const categorias = new Map();
  let ordenCategoria = db.prepare('SELECT COALESCE(MAX(orden) + 1, 0) AS n FROM categorias_menu WHERE idCompania = ?').get(idCompania).n;
  for (const entrada of menu.categorias || []) {
    const existente = db.prepare('SELECT idCategoriaMenu FROM categorias_menu WHERE idCompania = ? AND nombre = ? COLLATE NOCASE').get(idCompania, entrada.nombre.trim());
    if (existente) {
      categorias.set(normalizar(entrada.nombre), existente.idCategoriaMenu);
      resumen.categoriasExistentes += 1;
      continue;
    }
    const id = db.prepare(`
      INSERT INTO categorias_menu (idCompania, nombre, color, icono, orden, activa, fechaRegistro) VALUES (?, ?, ?, ?, ?, 1, ?)
    `).run(idCompania, entrada.nombre.trim(), entrada.color || '#1976d2', entrada.icono || 'mdi-silverware-fork-knife', ordenCategoria++, nowSql()).lastInsertRowid;
    categorias.set(normalizar(entrada.nombre), id);
    resumen.categoriasCreadas += 1;
  }

  // --- Opciones (y productos de adicion que falten) ---
  const opciones = [];
  for (const entrada of menu.opciones || []) {
    const contexto = `Opcion "${entrada.nombre}"`;
    const tipo = String(entrada.tipo || '').toUpperCase();
    const sabor = String(entrada.sabor || '').toUpperCase();
    if (!TIPOS_OPCION.includes(tipo)) { errores.push(`${contexto}: tipo invalido "${entrada.tipo}"`); continue; }
    if (!SABORES.includes(sabor)) { errores.push(`${contexto}: sabor invalido "${entrada.sabor}"`); continue; }
    let idProducto = null;
    if (entrada.producto) {
      idProducto = buscarProducto(entrada.producto, contexto)?.idProducto ?? null;
    } else if (entrada.precio !== undefined) {
      const linea = db.prepare('SELECT idLineaProducto FROM lineas_producto WHERE idCompania = ? AND nombre = ? COLLATE NOCASE').get(idCompania, String(entrada.linea || '').trim());
      if (!linea) { errores.push(`${contexto}: no existe la linea "${entrada.linea}"`); continue; }
      const descripcion = entrada.nombreProducto || entrada.nombre;
      const existente = productos.find((producto) => normalizar(producto.descripcion) === normalizar(descripcion));
      if (existente) {
        idProducto = existente.idProducto;
        if (Number(existente.precioVenta) !== Number(entrada.precio)) {
          avisos.push(`${contexto}: se reutiliza el producto "${existente.descripcion}" con precio ${existente.precioVenta} (el JSON dice ${entrada.precio})`);
        }
      } else {
        idProducto = db.prepare(`
          INSERT INTO productos (idCompania, codigoBarras, descripcion, precioCompra, precioVenta, existencia, stock, idLineaProducto)
          VALUES (?, ?, ?, 0, ?, 0, 0, ?)
        `).run(idCompania, siguienteCodigoProducto(), descripcion.trim(), Number(entrada.precio), linea.idLineaProducto).lastInsertRowid;
        productos.push({ idProducto, descripcion, precioVenta: Number(entrada.precio) });
        resumen.productosAdicionCreados += 1;
      }
    }
    if (tipo === 'ADICION' && !idProducto) { errores.push(`${contexto}: una adicion necesita "producto" o "precio" + "linea"`); continue; }
    const existente = db.prepare('SELECT * FROM opciones_menu WHERE idCompania = ? AND tipo = ? AND nombre = ? COLLATE NOCASE').get(idCompania, tipo, entrada.nombre.trim());
    if (existente) {
      opciones.push(existente);
      resumen.opcionesExistentes += 1;
      if (idProducto && existente.idProducto !== idProducto) avisos.push(`${contexto}: ya existia con otro producto; se deja como estaba`);
      continue;
    }
    const id = db.prepare(`
      INSERT INTO opciones_menu (idCompania, nombre, tipo, sabor, idProducto, activo, agotado, fechaRegistro) VALUES (?, ?, ?, ?, ?, 1, 0, ?)
    `).run(idCompania, entrada.nombre.trim(), tipo, sabor, idProducto, nowSql()).lastInsertRowid;
    opciones.push(db.prepare('SELECT * FROM opciones_menu WHERE idOpcion = ?').get(id));
    resumen.opcionesCreadas += 1;
  }
  const todasLasOpciones = db.prepare('SELECT * FROM opciones_menu WHERE idCompania = ?').all(idCompania);
  function buscarOpcion(nombre, compatible, contexto) {
    const candidatas = todasLasOpciones.filter((opcion) => normalizar(opcion.nombre) === normalizar(nombre) && compatible(opcion));
    if (candidatas.length === 1) return candidatas[0];
    // Con nombres repetidos entre tipos (salsa "Arequipe" y adicion "Arequipe") se prefiere la adicion pura en grupos de adiciones.
    const adicion = candidatas.find((opcion) => opcion.tipo === 'ADICION');
    if (candidatas.length > 1 && adicion) return adicion;
    errores.push(candidatas.length ? `${contexto}: "${nombre}" es ambiguo` : `${contexto}: no existe una opcion compatible llamada "${nombre}"`);
    return null;
  }

  // --- Grupos ---
  const grupos = new Map();
  for (const entrada of menu.grupos || []) {
    const contexto = `Grupo "${entrada.nombre}"`;
    const tipo = String(entrada.tipo || '').toUpperCase();
    if (!TIPOS_GRUPO.includes(tipo)) { errores.push(`${contexto}: tipo invalido "${entrada.tipo}"`); continue; }
    const compatible = tipo === 'ADICIONES' ? (opcion) => Boolean(opcion.idProducto) : (opcion) => opcion.tipo !== 'ADICION';
    const idsOpciones = (entrada.opciones || []).map((nombre) => buscarOpcion(nombre, compatible, contexto)?.idOpcion).filter(Boolean);
    const existente = db.prepare('SELECT idGrupoOpciones, tipo FROM grupos_opciones WHERE idCompania = ? AND nombre = ? COLLATE NOCASE').get(idCompania, entrada.nombre.trim());
    if (existente) {
      grupos.set(normalizar(entrada.nombre), existente);
      resumen.gruposExistentes += 1;
      avisos.push(`${contexto}: ya existia; no se cambian sus opciones`);
      continue;
    }
    const id = db.prepare('INSERT INTO grupos_opciones (idCompania, nombre, tipo, activo, fechaRegistro) VALUES (?, ?, ?, 1, ?)')
      .run(idCompania, entrada.nombre.trim(), tipo, nowSql()).lastInsertRowid;
    idsOpciones.forEach((idOpcion, indice) => {
      db.prepare('INSERT INTO grupos_opciones_items (idGrupoOpciones, idOpcion, idCompania, orden) VALUES (?, ?, ?, ?)').run(id, idOpcion, idCompania, indice);
    });
    grupos.set(normalizar(entrada.nombre), { idGrupoOpciones: id, tipo });
    resumen.gruposCreados += 1;
  }
  const buscarGrupo = (nombre, tipo, contexto) => {
    const grupo = grupos.get(normalizar(nombre))
      || db.prepare('SELECT idGrupoOpciones, tipo FROM grupos_opciones WHERE idCompania = ? AND nombre = ? COLLATE NOCASE').get(idCompania, String(nombre).trim());
    if (!grupo) { errores.push(`${contexto}: no existe el grupo "${nombre}"`); return null; }
    if (grupo.tipo !== tipo) { errores.push(`${contexto}: el grupo "${nombre}" no es de tipo ${tipo}`); return null; }
    return grupo;
  };

  // --- Productos del menu ---
  for (const entrada of menu.productos || []) {
    const contexto = `Producto "${entrada.nombre}"`;
    if (db.prepare('SELECT 1 FROM productos_menu WHERE idCompania = ? AND nombre = ? COLLATE NOCASE').get(idCompania, entrada.nombre.trim())) {
      resumen.productosMenuExistentes += 1;
      avisos.push(`${contexto}: ya existia; no se modifica`);
      continue;
    }
    const idCategoriaMenu = categorias.get(normalizar(entrada.categoria))
      || db.prepare('SELECT idCategoriaMenu FROM categorias_menu WHERE idCompania = ? AND nombre = ? COLLATE NOCASE').get(idCompania, String(entrada.categoria || '').trim())?.idCategoriaMenu;
    if (!idCategoriaMenu) { errores.push(`${contexto}: no existe la categoria "${entrada.categoria}"`); continue; }
    const variantes = (entrada.variantes || []).map((variante) => ({
      nombreCorto: String(variante.nombreCorto || '').trim(),
      idProducto: buscarProducto(variante.producto, `${contexto}, tamano ${variante.nombreCorto || ''}`)?.idProducto ?? null
    }));
    if (!variantes.length) { errores.push(`${contexto}: no tiene tamanos`); continue; }
    if (variantes.length > 1 && variantes.some((variante) => !variante.nombreCorto)) errores.push(`${contexto}: con varios tamanos, cada uno necesita nombre corto`);
    if (variantes.some((variante) => !variante.idProducto)) continue;

    const orden = db.prepare('SELECT COALESCE(MAX(orden) + 1, 0) AS n FROM productos_menu WHERE idCompania = ? AND idCategoriaMenu = ?').get(idCompania, idCategoriaMenu).n;
    const idProductoMenu = db.prepare(`
      INSERT INTO productos_menu (idCompania, idCategoriaMenu, nombre, descripcion, orden, activo, fechaRegistro) VALUES (?, ?, ?, ?, ?, 1, ?)
    `).run(idCompania, idCategoriaMenu, entrada.nombre.trim(), String(entrada.descripcion || '').trim(), orden, nowSql()).lastInsertRowid;
    const idsVariante = new Map();
    variantes.forEach((variante, indice) => {
      const id = db.prepare(`
        INSERT INTO variantes_producto_menu (idCompania, idProductoMenu, idProducto, nombreCorto, orden, agotado) VALUES (?, ?, ?, ?, ?, 0)
      `).run(idCompania, idProductoMenu, variante.idProducto, variante.nombreCorto, indice).lastInsertRowid;
      idsVariante.set(normalizar(variante.nombreCorto), id);
    });

    let ordenGrupo = 0;
    for (const asignacion of entrada.grupos || []) {
      const grupo = buscarGrupo(asignacion.grupo, 'SELECCION', contexto);
      if (!grupo) continue;
      const incluidas = Number(asignacion.incluidas ?? 1);
      const minimo = Number(asignacion.minimo ?? incluidas);
      if (!Number.isInteger(incluidas) || incluidas < 1 || !Number.isInteger(minimo) || minimo < 0 || minimo > incluidas) {
        errores.push(`${contexto}, grupo "${asignacion.grupo}": incluidas ${incluidas} y minimo ${minimo} no son validos`);
        continue;
      }
      const idAsignacion = db.prepare(`
        INSERT INTO productos_menu_grupos (idCompania, idProductoMenu, idGrupoOpciones, orden, incluidas, minimo, permiteRepetir) VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(idCompania, idProductoMenu, grupo.idGrupoOpciones, ordenGrupo++, incluidas, minimo, asignacion.permiteRepetir ? 1 : 0).lastInsertRowid;
      for (const [nombreTamano, regla] of Object.entries(asignacion.porTamano || {})) {
        const idVariante = idsVariante.get(normalizar(nombreTamano));
        const incluidasT = Number(regla.incluidas);
        const minimoT = Number(regla.minimo ?? incluidasT);
        if (!idVariante) { errores.push(`${contexto}: el tamano "${nombreTamano}" de la regla de "${asignacion.grupo}" no existe`); continue; }
        if (!Number.isInteger(incluidasT) || incluidasT < 1 || minimoT < 0 || minimoT > incluidasT) {
          errores.push(`${contexto}, ${nombreTamano}: regla de "${asignacion.grupo}" invalida`);
          continue;
        }
        if (incluidasT === incluidas && minimoT === minimo) continue;
        db.prepare('INSERT INTO productos_menu_grupo_variantes (idProductoMenuGrupo, idVariante, idCompania, incluidas, minimo) VALUES (?, ?, ?, ?, ?)')
          .run(idAsignacion, idVariante, idCompania, incluidasT, minimoT);
      }
    }
    for (const nombreGrupo of entrada.adiciones || []) {
      const grupo = buscarGrupo(nombreGrupo, 'ADICIONES', contexto);
      if (!grupo) continue;
      db.prepare(`
        INSERT INTO productos_menu_grupos (idCompania, idProductoMenu, idGrupoOpciones, orden, incluidas, minimo, permiteRepetir) VALUES (?, ?, ?, ?, 0, 0, 0)
      `).run(idCompania, idProductoMenu, grupo.idGrupoOpciones, ordenGrupo++);
    }
    (entrada.receta || []).forEach((ingrediente, indice) => {
      const nombre = typeof ingrediente === 'string' ? ingrediente : ingrediente.ingrediente;
      const opcion = buscarOpcion(nombre, (item) => item.tipo !== 'ADICION', contexto);
      if (!opcion) return;
      const removible = typeof ingrediente === 'string' ? 1 : (ingrediente.removible === false ? 0 : 1);
      db.prepare('INSERT INTO recetas_producto_menu (idProductoMenu, idOpcion, idCompania, removible, orden) VALUES (?, ?, ?, ?, ?)')
        .run(idProductoMenu, opcion.idOpcion, idCompania, removible, indice);
    });
    resumen.productosMenuCreados += 1;
  }

  if (errores.length) throw new Error('ERRORES_DE_CARGA');
  if (!aplicar) throw new Error('SIMULACION');
  db.prepare('INSERT INTO comun (clave, valor, idCompania) VALUES (?, ?, ?)').run(marcador, `aplicado ${nowSql()}`, idCompania);
}

try {
  db.transaction(ejecutar)();
  console.log(`Carga aplicada en la compania ${idCompania}.`);
} catch (err) {
  if (err.message === 'SIMULACION') console.log(`SIMULACION (no se escribio nada). Para aplicar, agrega --aplicar.${previo ? ` Ojo: ya se aplico antes (${previo.valor}).` : ''}`);
  else if (err.message === 'ERRORES_DE_CARGA') console.log('No se escribio nada porque hay errores.');
  else throw err;
}
console.log('Resumen:', resumen);
if (avisos.length) console.log('Avisos:\n - ' + avisos.join('\n - '));
if (errores.length) {
  console.log('Errores:\n - ' + errores.join('\n - '));
  process.exitCode = 1;
}
