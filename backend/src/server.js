import cors from 'cors';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import Database from 'better-sqlite3';
import { createToken, hashPassword, readToken, verifyPassword } from './auth.js';
import { dataDir, db, getAuthSecret, pendingRestorePath } from './db.js';
import { normalizarDescripcion, normalizeDateTimeInput, nowSql, numeric, requireFields } from './utils.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const port = process.env.PORT || 3020;
const printerName = process.env.POS_PRINTER || 'EPSON_TM_T20II';
const printEnabled = process.env.PRINT_ENABLED !== 'false';
const restoreKey = process.env.RESTORE_KEY || '';
const frontendDist = path.resolve(__dirname, '..', '..', 'frontend', 'dist');
const DELETE_PASSWORD_SETTING = 'PRESTAMOS_APORTES_DELETE_PASSWORD_HASH';
const authSecret = getAuthSecret();
const PUBLIC_API_PATHS = new Set(['/salud', '/login']);

app.disable('etag');
app.set('trust proxy', 1);
if (process.env.CORS_ORIGIN) app.use(cors({ origin: process.env.CORS_ORIGIN.split(',') }));
else if (process.env.NODE_ENV !== 'production') app.use(cors());
app.use(express.json());
app.use('/api', (_req, res, next) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.set('Pragma', 'no-cache');
  res.set('Expires', '0');
  next();
});

app.use('/api', (req, res, next) => {
  if (PUBLIC_API_PATHS.has(req.path)) return next();
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  const data = readToken(token, authSecret);
  const usuario = data && db.prepare('SELECT idUsuario, nombre FROM usuarios WHERE idUsuario = ?').get(data.sub);
  if (!usuario) return res.status(401).json({ error: 'Sesion invalida o expirada. Ingresa de nuevo.' });
  req.usuario = usuario;
  next();
});

app.get('/api/salud', (req, res) => {
  res.json({ ok: true });
});

function companiaId(req) {
  return numeric(req.headers['x-compania-id'] || req.query.idCompania || 1, 1);
}

function queryLimit(req, fallback = 100, max = 5000) {
  if (req.query.limite === 'todos') return 0;
  return Math.min(Math.max(numeric(req.query.limite, fallback), 1), max);
}

function siguienteCodigoProducto(idCompania) {
  const productos = db.prepare(`
    SELECT idProducto, codigoBarras
    FROM productos
    WHERE idCompania = ?
  `).all(idCompania);

  let candidato = null;
  for (const producto of productos) {
    const codigo = String(producto.codigoBarras || '').trim();
    const match = codigo.match(/^(.*?)(\d+)$/);
    if (!match) continue;
    const numero = Number(match[2]);
    if (!Number.isFinite(numero)) continue;
    if (!candidato || numero > candidato.numero) {
      candidato = { prefijo: match[1], numero, ancho: match[2].length };
    }
  }

  if (candidato) {
    const siguiente = String(candidato.numero + 1).padStart(candidato.ancho, '0');
    return `${candidato.prefijo}${siguiente}`;
  }

  const maxId = productos.reduce((max, producto) => Math.max(max, numeric(producto.idProducto, 0)), 0);
  return String(maxId + 1);
}

function validarCodigoProductoDisponible(idCompania, codigoBarras, idProductoExcluir = null) {
  const codigo = String(codigoBarras || '').trim();
  if (!codigo) return null;
  const existente = db.prepare(`
    SELECT idProducto
    FROM productos
    WHERE idCompania = ? AND codigoBarras = ? AND (? IS NULL OR idProducto <> ?)
  `).get(idCompania, codigo, idProductoExcluir, idProductoExcluir);
  if (!existente) return codigo;
  const error = new Error(`Ya existe un producto con el codigo ${codigo}`);
  error.status = 409;
  error.payload = { code: 'PRODUCTO_CODIGO_DUPLICADO', codigoBarras: codigo };
  throw error;
}

function httpError(status, message, payload) {
  const error = new Error(message);
  error.status = status;
  if (payload) error.payload = payload;
  return error;
}

function esErrorUnico(err) {
  return err?.code === 'SQLITE_CONSTRAINT_UNIQUE' || /UNIQUE constraint failed/.test(err?.message || '');
}

// CRUD de catalogos simples por compania: { id, idCompania, nombre, <campoActivo>, fechaRegistro }.
// usos: [{ campo, sql }] donde sql cuenta referencias usando el parametro @id.
// camposExtra: { campo: (valor, idCompania, registroActual) => valorNormalizado } para columnas adicionales editables.
// ordenarPor: SQL del ORDER BY del listado. columnasCalculadas: [{ campo, sql }] de solo lectura que no cuentan como uso
// (design 004 D-08). filtros: { parametroQuery: (valor) => ({ sql, params }) } para filtrar el listado.
// validar: (registroFinal, idCompania, registroActual) => void, se llama antes de insertar o actualizar.
function registrarCatalogo({
  ruta, tabla, id, campoActivo, etiqueta, usos = [], camposExtra = {},
  ordenarPor = 't.nombre COLLATE NOCASE', columnasCalculadas = [], filtros = {}, validar = null, porDefecto = null
}) {
  const columnasUso = [...usos, ...columnasCalculadas].map((uso) => `(${uso.sql.replaceAll('@id', `t.${id}`)}) AS ${uso.campo}`).join(', ');
  const selectBase = `SELECT t.*${columnasUso ? `, ${columnasUso}` : ''} FROM ${tabla} t`;
  const obtener = (idCompania, idRegistro) => db.prepare(`${selectBase} WHERE t.idCompania = ? AND t.${id} = ?`).get(idCompania, idRegistro);
  const nombreValido = (valor) => {
    const nombre = String(valor ?? '').trim();
    if (!nombre) throw httpError(400, 'El nombre es obligatorio');
    return nombre;
  };
  const duplicado = (nombre) => httpError(409, `Ya existe ${etiqueta} con el nombre "${nombre}"`, { code: 'NOMBRE_DUPLICADO' });

  app.get(ruta, (req, res) => {
    const filtroActivo = req.query.incluirInactivas === '1' ? '' : `AND t.${campoActivo} = 1`;
    const extrasSql = [];
    const extrasParams = [];
    for (const [parametro, construir] of Object.entries(filtros)) {
      if (req.query[parametro] === undefined || req.query[parametro] === '') continue;
      const { sql, params } = construir(req.query[parametro]);
      extrasSql.push(`AND ${sql}`);
      extrasParams.push(...params);
    }
    res.json(db.prepare(`${selectBase} WHERE t.idCompania = ? ${filtroActivo} ${extrasSql.join(' ')} ORDER BY ${ordenarPor}`)
      .all(companiaId(req), ...extrasParams));
  });

  app.post(ruta, (req, res) => {
    const idCompania = companiaId(req);
    const nombre = nombreValido(req.body.nombre);
    const extras = Object.entries(camposExtra)
      .filter(([campo]) => req.body[campo] !== undefined)
      .map(([campo, normalizar]) => [campo, normalizar(req.body[campo], idCompania, null)]);
    if (porDefecto) {
      for (const [campo, valor] of Object.entries(porDefecto(idCompania))) {
        if (!extras.some(([existente]) => existente === campo)) extras.push([campo, valor]);
      }
    }
    if (validar) validar({ nombre, ...Object.fromEntries(extras) }, idCompania, null);
    try {
      const columnas = ['idCompania', 'nombre', campoActivo, 'fechaRegistro', ...extras.map(([campo]) => campo)];
      const result = db.prepare(`INSERT INTO ${tabla} (${columnas.join(', ')}) VALUES (${columnas.map(() => '?').join(', ')})`)
        .run(idCompania, nombre, 1, nowSql(), ...extras.map(([, valor]) => valor));
      res.status(201).json(obtener(idCompania, result.lastInsertRowid));
    } catch (err) {
      if (esErrorUnico(err)) throw duplicado(nombre);
      throw err;
    }
  });

  app.put(`${ruta}/:id`, (req, res) => {
    const idCompania = companiaId(req);
    const actual = obtener(idCompania, req.params.id);
    if (!actual) throw httpError(404, `No se encontro ${etiqueta}`);
    const cambios = {};
    if (req.body.nombre !== undefined) cambios.nombre = nombreValido(req.body.nombre);
    if (req.body[campoActivo] !== undefined) cambios[campoActivo] = req.body[campoActivo] === true || Number(req.body[campoActivo]) === 1 ? 1 : 0;
    for (const [campo, normalizar] of Object.entries(camposExtra)) {
      if (req.body[campo] !== undefined) cambios[campo] = normalizar(req.body[campo], idCompania, actual);
    }
    if (validar) validar({ ...actual, ...cambios }, idCompania, actual);
    const campos = Object.keys(cambios);
    if (campos.length) {
      try {
        db.prepare(`UPDATE ${tabla} SET ${campos.map((campo) => `${campo} = ?`).join(', ')} WHERE idCompania = ? AND ${id} = ?`)
          .run(...campos.map((campo) => cambios[campo]), idCompania, req.params.id);
      } catch (err) {
        if (esErrorUnico(err)) throw duplicado(cambios.nombre);
        throw err;
      }
    }
    res.json(obtener(idCompania, req.params.id));
  });

  app.delete(`${ruta}/:id`, (req, res) => {
    const idCompania = companiaId(req);
    const actual = obtener(idCompania, req.params.id);
    if (!actual) throw httpError(404, `No se encontro ${etiqueta}`);
    const enUso = usos.filter((uso) => Number(actual[uso.campo]) > 0);
    if (enUso.length) {
      throw httpError(409, `No se puede eliminar ${etiqueta} porque esta en uso. Puedes desactivar el registro en su lugar.`, {
        code: 'EN_USO',
        ...Object.fromEntries(usos.map((uso) => [uso.campo, Number(actual[uso.campo])]))
      });
    }
    db.prepare(`DELETE FROM ${tabla} WHERE idCompania = ? AND ${id} = ?`).run(idCompania, req.params.id);
    res.status(204).end();
  });
}

const CATALOGO_CENTROS = { tabla: 'centros_costo', id: 'idCentroCosto', campoActivo: 'activo', etiqueta: 'El centro de costo' };
const CATALOGO_TIPOS = { tabla: 'tipos_gasto', id: 'idTipoGasto', campoActivo: 'activo', etiqueta: 'El tipo de gasto' };

// Valida una referencia a un catalogo de la compania. null = sin valor. Un registro inactivo
// solo se acepta si ya era el valor actual (p. ej. al editar sin cambiarlo).
function validarReferenciaCatalogo(catalogo, idCompania, valor, valorActual = null) {
  if (valor === null || valor === undefined || valor === '' || Number(valor) === 0) return null;
  const registro = db.prepare(`SELECT ${catalogo.id} AS id, ${catalogo.campoActivo} AS activo FROM ${catalogo.tabla} WHERE idCompania = ? AND ${catalogo.id} = ?`)
    .get(idCompania, numeric(valor, -1));
  if (!registro) throw httpError(400, `${catalogo.etiqueta} no existe en esta compania`);
  if (!registro.activo && registro.id !== valorActual) throw httpError(400, `${catalogo.etiqueta} esta inactivo`);
  return registro.id;
}

registrarCatalogo({
  ruta: '/api/lineas-producto',
  tabla: 'lineas_producto',
  id: 'idLineaProducto',
  campoActivo: 'activa',
  etiqueta: 'una linea de producto',
  usos: [
    { campo: 'cantidadProductos', sql: 'SELECT COUNT(*) FROM productos p WHERE p.idLineaProducto = @id' },
    { campo: 'cantidadVentas', sql: 'SELECT COUNT(DISTINCT pv.idVenta) FROM productos_vendidos pv WHERE pv.idLineaProducto = @id' }
  ],
  camposExtra: {
    idCentroCosto: (valor, idCompania, actual) => validarReferenciaCatalogo(CATALOGO_CENTROS, idCompania, valor, actual?.idCentroCosto ?? null)
  }
});

registrarCatalogo({
  ruta: '/api/centros-costo',
  ...CATALOGO_CENTROS,
  etiqueta: 'un centro de costo',
  usos: [
    { campo: 'cantidadItems', sql: 'SELECT COUNT(*) FROM productos_comprados pc WHERE pc.idCentroCosto = @id' },
    { campo: 'cantidadLineas', sql: 'SELECT COUNT(*) FROM lineas_producto lp WHERE lp.idCentroCosto = @id' }
  ]
});

registrarCatalogo({
  ruta: '/api/tipos-gasto',
  ...CATALOGO_TIPOS,
  etiqueta: 'un tipo de gasto',
  usos: [
    { campo: 'cantidadItems', sql: 'SELECT COUNT(*) FROM productos_comprados pc WHERE pc.idTipoGasto = @id' }
  ]
});

// Valida la linea a asignar: null = sin linea. Una linea inactiva solo se acepta si ya era la actual.
function validarLineaProducto(idCompania, valor, idLineaActual = null) {
  if (valor === null || valor === undefined || valor === '' || Number(valor) === 0) return null;
  const linea = db.prepare('SELECT idLineaProducto, activa FROM lineas_producto WHERE idCompania = ? AND idLineaProducto = ?').get(idCompania, numeric(valor, -1));
  if (!linea) throw httpError(400, 'La linea de producto no existe en esta compania');
  if (!linea.activa && linea.idLineaProducto !== idLineaActual) throw httpError(400, 'La linea de producto esta inactiva');
  return linea.idLineaProducto;
}

// Asigna la linea a los productos y clasifica sus renglones vendidos que aun no tienen linea (design 002 D-02).
function asignarLineaAProductos(idCompania, idLineaProducto, idProductos) {
  const ids = [...new Set(idProductos.map((valor) => numeric(valor, 0)).filter((valor) => valor > 0))];
  if (!ids.length) return { actualizados: 0, ventasClasificadas: 0 };
  const marcadores = ids.map(() => '?').join(',');
  const actualizados = db.prepare(`UPDATE productos SET idLineaProducto = ? WHERE idCompania = ? AND idProducto IN (${marcadores})`)
    .run(idLineaProducto, idCompania, ...ids).changes;
  let ventasClasificadas = 0;
  if (idLineaProducto !== null) {
    ventasClasificadas = db.prepare(`
      UPDATE productos_vendidos
      SET idLineaProducto = ?
      WHERE idLineaProducto IS NULL
        AND idProducto IN (SELECT idProducto FROM productos WHERE idCompania = ? AND idProducto IN (${marcadores}))
        AND idVenta IN (SELECT idVenta FROM ventas_contado WHERE idCompania = ?)
    `).run(idLineaProducto, idCompania, ...ids, idCompania).changes;
  }
  return { actualizados, ventasClasificadas };
}

app.post('/api/lineas-producto/asignar', (req, res) => {
  const idCompania = companiaId(req);
  if (!Array.isArray(req.body.idProductos) || req.body.idProductos.length === 0) {
    throw httpError(400, 'Selecciona al menos un producto');
  }
  const idLinea = validarLineaProducto(idCompania, req.body.idLineaProducto);
  const resultado = db.transaction(() => asignarLineaAProductos(idCompania, idLinea, req.body.idProductos))();
  res.json(resultado);
});

// Filtro comun de reportes de ventas: compania, rango por date(v.fecha) y usuario opcional.
function filtroVentasReporte(req) {
  const where = ['v.idCompania = ?'];
  const params = [companiaId(req)];
  if (req.query.desde) {
    where.push('date(v.fecha) >= date(?)');
    params.push(req.query.desde);
  }
  if (req.query.hasta) {
    where.push('date(v.fecha) <= date(?)');
    params.push(req.query.hasta);
  }
  if (req.query.idUsuario) {
    where.push('v.idUsuario = ?');
    params.push(numeric(req.query.idUsuario));
  }
  return { whereSql: `WHERE ${where.join(' AND ')}`, params };
}

function redondear(valor, decimales = 2) {
  const factor = 10 ** decimales;
  return Math.round(Number(valor || 0) * factor) / factor;
}

app.get('/api/reportes/ventas-por-linea', (req, res) => {
  const { whereSql, params } = filtroVentasReporte(req);
  const filas = db.prepare(`
    SELECT pv.idLineaProducto,
           l.nombre AS nombreLinea,
           pv.idProducto,
           pv.descripcion,
           SUM(pv.cantidadVendida) AS unidades,
           SUM(pv.precioVenta * pv.cantidadVendida) AS valor,
           COUNT(DISTINCT v.idVenta) AS numeroVentas
    FROM productos_vendidos pv
    INNER JOIN ventas_contado v ON v.idVenta = pv.idVenta
    LEFT JOIN lineas_producto l ON l.idLineaProducto = pv.idLineaProducto
    ${whereSql}
    GROUP BY pv.idLineaProducto, pv.idProducto, pv.descripcion
    ORDER BY valor DESC
  `).all(...params);
  const ventasPorLinea = db.prepare(`
    SELECT pv.idLineaProducto, COUNT(DISTINCT v.idVenta) AS numeroVentas
    FROM productos_vendidos pv
    INNER JOIN ventas_contado v ON v.idVenta = pv.idVenta
    ${whereSql}
    GROUP BY pv.idLineaProducto
  `).all(...params);
  const totales = db.prepare(`
    SELECT COUNT(DISTINCT v.idVenta) AS numeroVentas, COALESCE(SUM(pv.cantidadVendida), 0) AS unidades
    FROM productos_vendidos pv
    INNER JOIN ventas_contado v ON v.idVenta = pv.idVenta
    ${whereSql}
  `).get(...params);

  const lineas = new Map();
  for (const fila of filas) {
    const clave = fila.idLineaProducto ?? 'sin-linea';
    if (!lineas.has(clave)) {
      lineas.set(clave, {
        idLineaProducto: fila.idLineaProducto ?? null,
        nombre: fila.idLineaProducto == null ? 'Sin línea' : fila.nombreLinea,
        unidades: 0,
        valor: 0,
        numeroVentas: ventasPorLinea.find((item) => (item.idLineaProducto ?? null) === (fila.idLineaProducto ?? null))?.numeroVentas || 0,
        porcentaje: 0,
        productos: []
      });
    }
    const linea = lineas.get(clave);
    linea.unidades += fila.unidades;
    linea.valor += fila.valor;
    linea.productos.push({
      idProducto: fila.idProducto,
      descripcion: fila.descripcion,
      unidades: fila.unidades,
      valor: fila.valor,
      numeroVentas: fila.numeroVentas
    });
  }
  const totalVendido = [...lineas.values()].reduce((suma, linea) => suma + linea.valor, 0);
  const resultado = [...lineas.values()]
    .map((linea) => ({ ...linea, valor: redondear(linea.valor), porcentaje: totalVendido ? redondear((linea.valor / totalVendido) * 100) : 0 }))
    .sort((a, b) => (a.idLineaProducto === null) - (b.idLineaProducto === null) || b.valor - a.valor);

  res.json({ totalVendido: redondear(totalVendido), unidades: totales.unidades, numeroVentas: totales.numeroVentas, lineas: resultado });
});

// Items de compra de la compania en el rango (por date(compras.fecha)), con su clasificacion.
function itemsCompraEnRango(req) {
  const where = ['c.idCompania = ?'];
  const params = [companiaId(req)];
  if (req.query.desde) {
    where.push('date(c.fecha) >= date(?)');
    params.push(req.query.desde);
  }
  if (req.query.hasta) {
    where.push('date(c.fecha) <= date(?)');
    params.push(req.query.hasta);
  }
  return db.prepare(`
    SELECT pc.idProductoComprado, pc.idCompra, pc.descripcion, pc.cantidadComprada, pc.precioCompra,
           pc.precioCompra * pc.cantidadComprada AS valor,
           pc.idCentroCosto, cc.nombre AS centroCosto, pc.idTipoGasto, tg.nombre AS tipoGasto,
           c.fecha, p.nombre AS proveedor
    FROM productos_comprados pc
    INNER JOIN compras c ON c.idCompra = pc.idCompra
    LEFT JOIN proveedores p ON p.idProveedor = c.idProveedor
    LEFT JOIN centros_costo cc ON cc.idCentroCosto = pc.idCentroCosto
    LEFT JOIN tipos_gasto tg ON tg.idTipoGasto = pc.idTipoGasto
    WHERE ${where.join(' AND ')}
    ORDER BY c.fecha DESC, pc.idProductoComprado DESC
  `).all(...params);
}

// Agrupa items por centro (null = "Sin asignar") con desglose por tipo (null = "Sin tipo").
function agruparComprasPorCentro(items, incluirItems) {
  const centros = new Map();
  for (const item of items) {
    const clave = item.idCentroCosto ?? 'sin-centro';
    if (!centros.has(clave)) {
      centros.set(clave, { idCentroCosto: item.idCentroCosto ?? null, nombre: item.centroCosto ?? 'Sin asignar', total: 0, tipos: new Map(), items: [] });
    }
    const centro = centros.get(clave);
    centro.total += item.valor;
    const claveTipo = item.idTipoGasto ?? 'sin-tipo';
    const tipo = centro.tipos.get(claveTipo) || { idTipoGasto: item.idTipoGasto ?? null, nombre: item.tipoGasto ?? 'Sin tipo', total: 0 };
    tipo.total += item.valor;
    centro.tipos.set(claveTipo, tipo);
    if (incluirItems) centro.items.push(item);
  }
  return [...centros.values()].map((centro) => ({
    idCentroCosto: centro.idCentroCosto,
    nombre: centro.nombre,
    total: redondear(centro.total),
    porTipo: [...centro.tipos.values()].map((tipo) => ({ ...tipo, total: redondear(tipo.total) })).sort((a, b) => b.total - a.total),
    ...(incluirItems ? { items: centro.items } : {})
  }));
}

app.get('/api/reportes/compras-por-centro', (req, res) => {
  const items = itemsCompraEnRango(req);
  const total = items.reduce((suma, item) => suma + item.valor, 0);
  const centros = agruparComprasPorCentro(items, true)
    .map((centro) => ({ ...centro, porcentaje: total ? redondear((centro.total / total) * 100) : 0 }))
    .sort((a, b) => (a.idCentroCosto === null) - (b.idCentroCosto === null) || b.total - a.total);
  res.json({ total: redondear(total), centros });
});

// design 003 D-06: ventas de las lineas del centro (snapshot de linea; asociacion linea->centro actual) menos compras del centro.
app.get('/api/reportes/resultado-por-centro', (req, res) => {
  const idCompania = companiaId(req);
  const { whereSql, params } = filtroVentasReporte({ headers: req.headers, query: { desde: req.query.desde, hasta: req.query.hasta } });
  const ventasPorCentro = db.prepare(`
    SELECT l.idCentroCosto, SUM(pv.precioVenta * pv.cantidadVendida) AS ventas
    FROM productos_vendidos pv
    INNER JOIN ventas_contado v ON v.idVenta = pv.idVenta
    LEFT JOIN lineas_producto l ON l.idLineaProducto = pv.idLineaProducto
    ${whereSql}
    GROUP BY l.idCentroCosto
  `).all(...params);
  const comprasPorCentro = agruparComprasPorCentro(itemsCompraEnRango(req), false);
  const lineasPorCentro = db.prepare('SELECT idCentroCosto, nombre FROM lineas_producto WHERE idCompania = ? AND idCentroCosto IS NOT NULL ORDER BY nombre').all(idCompania);
  const centrosCompania = db.prepare('SELECT idCentroCosto, nombre FROM centros_costo WHERE idCompania = ? ORDER BY nombre COLLATE NOCASE').all(idCompania);

  const ventasDe = (idCentro) => ventasPorCentro.find((fila) => (fila.idCentroCosto ?? null) === idCentro)?.ventas || 0;
  const comprasDe = (idCentro) => comprasPorCentro.find((fila) => fila.idCentroCosto === idCentro) || { total: 0, porTipo: [] };

  const centros = [];
  const gastosSinLinea = [];
  for (const centro of centrosCompania) {
    const lineas = lineasPorCentro.filter((linea) => linea.idCentroCosto === centro.idCentroCosto).map((linea) => linea.nombre);
    const compras = comprasDe(centro.idCentroCosto);
    if (lineas.length) {
      const ventas = ventasDe(centro.idCentroCosto);
      centros.push({
        idCentroCosto: centro.idCentroCosto,
        nombre: centro.nombre,
        lineas,
        ventas: redondear(ventas),
        compras: compras.total,
        diferencia: redondear(ventas - compras.total),
        porTipo: compras.porTipo
      });
    } else if (compras.total) {
      gastosSinLinea.push({ idCentroCosto: centro.idCentroCosto, nombre: centro.nombre, total: compras.total, porTipo: compras.porTipo });
    }
  }

  const totalVentas = ventasPorCentro.reduce((suma, fila) => suma + fila.ventas, 0);
  const totalCompras = comprasPorCentro.reduce((suma, fila) => suma + fila.total, 0);
  const sinAsignar = comprasDe(null);
  res.json({
    totalVentas: redondear(totalVentas),
    totalCompras: redondear(totalCompras),
    centros: centros.sort((a, b) => b.ventas - a.ventas),
    gastosSinLinea: gastosSinLinea.sort((a, b) => b.total - a.total),
    ventasSinCentro: redondear(ventasDe(null)),
    comprasSinAsignar: { total: sinAsignar.total, porTipo: sinAsignar.porTipo }
  });
});

// ============================================================================
// Feature 004: configuracion del menu (design 004).
// Las variantes y las opciones cobrables se enlazan con productos existentes, de donde toman
// precio, existencia y linea (D-01, D-12). Nada de este bloque escribe en tablas existentes.
// ============================================================================

const TIPOS_OPCION = ['INGREDIENTE', 'TOPPING', 'SALSA', 'ADICION'];
const SABORES = ['DULCE', 'SALADA'];
const TIPOS_GRUPO = ['SELECCION', 'ADICIONES'];

function enteroNoNegativo(valor, campo) {
  const n = Number(valor);
  if (!Number.isInteger(n) || n < 0) throw httpError(400, `${campo} debe ser un numero entero mayor o igual a 0`);
  return n;
}

function booleano01(valor) {
  return valor === true || valor === '1' || Number(valor) === 1 ? 1 : 0;
}

function enumValido(valor, lista, campo) {
  const normalizado = String(valor ?? '').trim().toUpperCase();
  if (!lista.includes(normalizado)) throw httpError(400, `${campo} no es valido. Valores posibles: ${lista.join(', ')}`);
  return normalizado;
}

// Producto existente de la compania; null = sin producto.
function productoDeCompania(idCompania, valor) {
  if (valor === null || valor === undefined || valor === '' || Number(valor) === 0) return null;
  const producto = db.prepare('SELECT idProducto FROM productos WHERE idCompania = ? AND idProducto = ?').get(idCompania, numeric(valor, -1));
  if (!producto) throw httpError(400, 'El producto no existe en esta compania');
  return producto.idProducto;
}

// Reordena todos los registros de una tabla (opcionalmente dentro de un filtro) segun la lista de ids.
function reordenar({ tabla, id, idCompania, ids, filtroSql = '', filtroParams = [] }) {
  const actuales = db.prepare(`SELECT ${id} AS id FROM ${tabla} WHERE idCompania = ? ${filtroSql}`).all(idCompania, ...filtroParams).map((fila) => fila.id);
  const pedidos = (Array.isArray(ids) ? ids : []).map((valor) => numeric(valor, -1));
  const validos = pedidos.length === actuales.length
    && new Set(pedidos).size === pedidos.length
    && pedidos.every((valor) => actuales.includes(valor));
  if (!validos) throw httpError(400, 'La lista de orden debe incluir exactamente todos los registros, sin repetir');
  db.transaction(() => {
    const actualizar = db.prepare(`UPDATE ${tabla} SET orden = ? WHERE idCompania = ? AND ${id} = ?`);
    pedidos.forEach((valor, indice) => actualizar.run(indice, idCompania, valor));
  })();
}

// --- Categorias de menu (RF-01) ---

app.put('/api/menu/categorias/orden', (req, res) => {
  const idCompania = companiaId(req);
  reordenar({ tabla: 'categorias_menu', id: 'idCategoriaMenu', idCompania, ids: req.body.ids });
  res.json(db.prepare('SELECT * FROM categorias_menu WHERE idCompania = ? ORDER BY orden, nombre COLLATE NOCASE').all(idCompania));
});

registrarCatalogo({
  ruta: '/api/menu/categorias',
  tabla: 'categorias_menu',
  id: 'idCategoriaMenu',
  campoActivo: 'activa',
  etiqueta: 'una categoria de menu',
  usos: [{ campo: 'cantidadProductos', sql: 'SELECT COUNT(*) FROM productos_menu pm WHERE pm.idCategoriaMenu = @id' }],
  camposExtra: {
    color: (valor) => {
      const color = String(valor ?? '').trim().toLowerCase();
      if (!/^#[0-9a-f]{6}$/.test(color)) throw httpError(400, 'El color debe tener el formato #rrggbb');
      return color;
    },
    icono: (valor) => {
      const icono = String(valor ?? '').trim();
      if (!/^mdi-[a-z0-9-]+$/.test(icono)) throw httpError(400, 'El icono no es valido');
      return icono;
    },
    orden: (valor) => enteroNoNegativo(valor, 'El orden')
  },
  ordenarPor: 't.orden, t.nombre COLLATE NOCASE',
  porDefecto: (idCompania) => ({
    orden: db.prepare('SELECT COALESCE(MAX(orden) + 1, 0) AS siguiente FROM categorias_menu WHERE idCompania = ?').get(idCompania).siguiente
  })
});

// --- Catalogo de opciones (RF-03, D-12) ---

registrarCatalogo({
  ruta: '/api/menu/opciones',
  tabla: 'opciones_menu',
  id: 'idOpcion',
  campoActivo: 'activo',
  etiqueta: 'una opcion',
  usos: [
    { campo: 'cantidadGrupos', sql: 'SELECT COUNT(*) FROM grupos_opciones_items gi WHERE gi.idOpcion = @id' },
    { campo: 'cantidadRecetas', sql: 'SELECT COUNT(*) FROM recetas_producto_menu r WHERE r.idOpcion = @id' }
  ],
  columnasCalculadas: [
    { campo: 'producto', sql: 'SELECT p.descripcion FROM productos p WHERE p.idProducto = t.idProducto' },
    { campo: 'precio', sql: 'SELECT p.precioVenta FROM productos p WHERE p.idProducto = t.idProducto' },
    { campo: 'lineaProducto', sql: 'SELECT l.nombre FROM productos p JOIN lineas_producto l ON l.idLineaProducto = p.idLineaProducto WHERE p.idProducto = t.idProducto' },
    {
      campo: 'cantidadGruposAdiciones',
      sql: "SELECT COUNT(*) FROM grupos_opciones_items gi JOIN grupos_opciones g ON g.idGrupoOpciones = gi.idGrupoOpciones WHERE gi.idOpcion = @id AND g.tipo = 'ADICIONES'"
    }
  ],
  camposExtra: {
    tipo: (valor) => enumValido(valor, TIPOS_OPCION, 'El tipo'),
    sabor: (valor) => enumValido(valor, SABORES, 'La clasificacion dulce o salada'),
    idProducto: (valor, idCompania) => productoDeCompania(idCompania, valor),
    agotado: (valor) => booleano01(valor)
  },
  filtros: {
    tipo: (valor) => ({ sql: 't.tipo = ?', params: [enumValido(valor, TIPOS_OPCION, 'El tipo')] })
  },
  validar: (registro, _idCompania, actual) => {
    if (!registro.tipo) throw httpError(400, 'El tipo de la opcion es obligatorio');
    if (!registro.sabor) throw httpError(400, 'Indica si la opcion es dulce o salada');
    if (registro.tipo === 'ADICION' && !registro.idProducto) {
      throw httpError(400, 'Una adicion debe estar enlazada con un producto, del que toma su precio');
    }
    if (actual && actual.tipo !== registro.tipo && (Number(actual.cantidadGrupos) > 0 || Number(actual.cantidadRecetas) > 0)) {
      throw httpError(400, 'No se puede cambiar el tipo de una opcion que esta en grupos o recetas');
    }
    if (actual && actual.idProducto && !registro.idProducto && Number(actual.cantidadGruposAdiciones) > 0) {
      throw httpError(400, 'La opcion esta en un grupo de adiciones: necesita un producto para cobrarse');
    }
  }
});

// --- Grupos de opciones (RF-04, D-03) ---

function opcionesDeGrupos(idCompania) {
  const filas = db.prepare(`
    SELECT gi.idGrupoOpciones, gi.orden, o.idOpcion, o.nombre, o.tipo, o.sabor, o.activo, o.agotado, o.idProducto,
           p.precioVenta AS precio
    FROM grupos_opciones_items gi
    JOIN opciones_menu o ON o.idOpcion = gi.idOpcion
    LEFT JOIN productos p ON p.idProducto = o.idProducto
    WHERE gi.idCompania = ?
    ORDER BY gi.idGrupoOpciones, gi.orden, o.nombre COLLATE NOCASE
  `).all(idCompania);
  const porGrupo = new Map();
  for (const fila of filas) {
    if (!porGrupo.has(fila.idGrupoOpciones)) porGrupo.set(fila.idGrupoOpciones, []);
    const { idGrupoOpciones, ...opcion } = fila;
    porGrupo.get(idGrupoOpciones).push(opcion);
  }
  return porGrupo;
}

function listarGrupos(idCompania, { incluirInactivos = false, idGrupoOpciones = null } = {}) {
  const grupos = db.prepare(`
    SELECT g.*,
           (SELECT COUNT(*) FROM productos_menu_grupos pg WHERE pg.idGrupoOpciones = g.idGrupoOpciones) AS cantidadProductos
    FROM grupos_opciones g
    WHERE g.idCompania = ? ${incluirInactivos ? '' : 'AND g.activo = 1'} ${idGrupoOpciones ? 'AND g.idGrupoOpciones = ?' : ''}
    ORDER BY g.nombre COLLATE NOCASE
  `).all(idCompania, ...(idGrupoOpciones ? [idGrupoOpciones] : []));
  const opciones = opcionesDeGrupos(idCompania);
  return grupos.map((grupo) => ({ ...grupo, opciones: opciones.get(grupo.idGrupoOpciones) || [] }));
}

// Va antes de registrarCatalogo para que el listado incluya las opciones de cada grupo.
app.get('/api/menu/grupos', (req, res) => {
  res.json(listarGrupos(companiaId(req), { incluirInactivos: req.query.incluirInactivas === '1' }));
});

registrarCatalogo({
  ruta: '/api/menu/grupos',
  tabla: 'grupos_opciones',
  id: 'idGrupoOpciones',
  campoActivo: 'activo',
  etiqueta: 'un grupo de opciones',
  usos: [{ campo: 'cantidadProductos', sql: 'SELECT COUNT(*) FROM productos_menu_grupos pg WHERE pg.idGrupoOpciones = @id' }],
  columnasCalculadas: [{ campo: 'cantidadOpciones', sql: 'SELECT COUNT(*) FROM grupos_opciones_items gi WHERE gi.idGrupoOpciones = @id' }],
  camposExtra: { tipo: (valor) => enumValido(valor, TIPOS_GRUPO, 'El tipo de grupo') },
  validar: (registro, _idCompania, actual) => {
    if (!registro.tipo) throw httpError(400, 'El tipo de grupo es obligatorio');
    if (actual && actual.tipo !== registro.tipo && Number(actual.cantidadOpciones) > 0) {
      throw httpError(400, 'No se puede cambiar el tipo de un grupo que ya tiene opciones');
    }
  }
});

// Una opcion es compatible con un grupo SELECCION si no es una adicion pura, y con un grupo
// ADICIONES si tiene producto para cobrarse (D-03, D-12).
function motivoOpcionIncompatible(tipoGrupo, opcion) {
  if (tipoGrupo === 'SELECCION' && opcion.tipo === 'ADICION') return `"${opcion.nombre}" es una adicion y no puede ir en un grupo de seleccion`;
  if (tipoGrupo === 'ADICIONES' && !opcion.idProducto) return `"${opcion.nombre}" no tiene producto enlazado, asi que no puede cobrarse como adicion`;
  return null;
}

app.put('/api/menu/grupos/:id/opciones', (req, res) => {
  const idCompania = companiaId(req);
  const grupo = db.prepare('SELECT * FROM grupos_opciones WHERE idCompania = ? AND idGrupoOpciones = ?').get(idCompania, req.params.id);
  if (!grupo) throw httpError(404, 'No se encontro el grupo de opciones');
  if (!Array.isArray(req.body.idOpciones)) throw httpError(400, 'Envia la lista de opciones del grupo');
  const ids = req.body.idOpciones.map((valor) => numeric(valor, -1));
  if (new Set(ids).size !== ids.length) throw httpError(400, 'Hay opciones repetidas en el grupo');
  const leerOpcion = db.prepare('SELECT * FROM opciones_menu WHERE idCompania = ? AND idOpcion = ?');
  for (const idOpcion of ids) {
    const opcion = leerOpcion.get(idCompania, idOpcion);
    if (!opcion) throw httpError(400, 'Una de las opciones no existe en esta compania');
    const motivo = motivoOpcionIncompatible(grupo.tipo, opcion);
    if (motivo) throw httpError(400, motivo, { code: 'OPCION_INCOMPATIBLE', idOpcion });
  }
  db.transaction(() => {
    db.prepare('DELETE FROM grupos_opciones_items WHERE idGrupoOpciones = ?').run(grupo.idGrupoOpciones);
    const insertar = db.prepare('INSERT INTO grupos_opciones_items (idGrupoOpciones, idOpcion, idCompania, orden) VALUES (?, ?, ?, ?)');
    ids.forEach((idOpcion, indice) => insertar.run(grupo.idGrupoOpciones, idOpcion, idCompania, indice));
  })();
  res.json(listarGrupos(idCompania, { incluirInactivos: true, idGrupoOpciones: grupo.idGrupoOpciones })[0]);
});

// --- Productos del menu (RF-02, RF-05, RF-06, RF-07, D-04, D-05) ---

function leerProductoMenu(idCompania, idProductoMenu) {
  const producto = db.prepare(`
    SELECT pm.*, c.nombre AS categoria, c.activa AS categoriaActiva
    FROM productos_menu pm
    JOIN categorias_menu c ON c.idCategoriaMenu = pm.idCategoriaMenu
    WHERE pm.idCompania = ? AND pm.idProductoMenu = ?
  `).get(idCompania, idProductoMenu);
  if (!producto) return null;
  const variantes = db.prepare(`
    SELECT v.idVariante, v.nombreCorto, v.idProducto, v.orden, v.agotado, p.descripcion AS producto, p.precioVenta AS precio
    FROM variantes_producto_menu v
    LEFT JOIN productos p ON p.idProducto = v.idProducto
    WHERE v.idProductoMenu = ?
    ORDER BY v.orden, v.idVariante
  `).all(idProductoMenu);
  const excepciones = db.prepare(`
    SELECT e.idProductoMenuGrupo, e.idVariante, e.incluidas, e.minimo
    FROM productos_menu_grupo_variantes e
    JOIN productos_menu_grupos pg ON pg.idProductoMenuGrupo = e.idProductoMenuGrupo
    WHERE pg.idProductoMenu = ?
  `).all(idProductoMenu);
  const grupos = db.prepare(`
    SELECT pg.idProductoMenuGrupo, pg.idGrupoOpciones, g.nombre, g.tipo, g.activo AS grupoActivo,
           pg.orden, pg.incluidas, pg.minimo, pg.permiteRepetir
    FROM productos_menu_grupos pg
    JOIN grupos_opciones g ON g.idGrupoOpciones = pg.idGrupoOpciones
    WHERE pg.idProductoMenu = ?
    ORDER BY pg.orden, pg.idProductoMenuGrupo
  `).all(idProductoMenu).map((grupo) => ({
    ...grupo,
    excepciones: excepciones
      .filter((excepcion) => excepcion.idProductoMenuGrupo === grupo.idProductoMenuGrupo)
      .map(({ idVariante, incluidas, minimo }) => ({ idVariante, incluidas, minimo }))
  }));
  const receta = db.prepare(`
    SELECT r.idOpcion, o.nombre, o.tipo, o.activo, o.agotado, r.removible, r.orden
    FROM recetas_producto_menu r
    JOIN opciones_menu o ON o.idOpcion = r.idOpcion
    WHERE r.idProductoMenu = ?
    ORDER BY r.orden, o.nombre COLLATE NOCASE
  `).all(idProductoMenu);
  return {
    ...producto,
    completo: variantes.length > 0 && variantes.every((variante) => variante.idProducto),
    variantes,
    grupos,
    receta
  };
}

// Valida el arbol completo de un producto del menu y lo devuelve normalizado (design 004 §6.1).
function validarArbolProductoMenu(idCompania, cuerpo, actual) {
  const nombre = String(cuerpo.nombre ?? '').trim();
  if (!nombre) throw httpError(400, 'El nombre del producto es obligatorio');

  const categoria = db.prepare('SELECT idCategoriaMenu, activa FROM categorias_menu WHERE idCompania = ? AND idCategoriaMenu = ?')
    .get(idCompania, numeric(cuerpo.idCategoriaMenu, -1));
  if (!categoria) throw httpError(400, 'Elige una categoria de esta compania');
  if (!categoria.activa && categoria.idCategoriaMenu !== actual?.idCategoriaMenu) throw httpError(400, 'La categoria esta inactiva');

  const variantesEntrada = Array.isArray(cuerpo.variantes) ? cuerpo.variantes : [];
  if (!variantesEntrada.length) throw httpError(400, 'Agrega al menos un tamano o variante');
  const variantesActuales = new Map((actual?.variantes || []).map((variante) => [variante.idVariante, variante]));
  const nombresCortos = new Set();
  const productosUsados = new Set();
  const variantes = variantesEntrada.map((entrada, indice) => {
    const idVariante = entrada.idVariante ? numeric(entrada.idVariante, -1) : null;
    const previa = idVariante ? variantesActuales.get(idVariante) : null;
    if (idVariante && !previa) throw httpError(400, 'Un tamano no pertenece a este producto');
    const nombreCorto = String(entrada.nombreCorto ?? '').trim();
    if (variantesEntrada.length > 1 && !nombreCorto) throw httpError(400, `Ponle nombre al tamano ${indice + 1} (por ejemplo "16 oz")`);
    const claveNombre = nombreCorto.toLowerCase();
    if (nombreCorto && nombresCortos.has(claveNombre)) throw httpError(400, `El tamano "${nombreCorto}" esta repetido`);
    nombresCortos.add(claveNombre);
    const idProducto = productoDeCompania(idCompania, entrada.idProducto);
    // Solo un tamano que ya estaba sin enlazar (copia, D-09) puede seguir sin producto.
    if (!idProducto && !(previa && previa.idProducto === null)) {
      throw httpError(400, `Elige el producto del tamano ${nombreCorto || indice + 1}`);
    }
    if (idProducto && productosUsados.has(idProducto)) throw httpError(400, 'Un mismo producto esta enlazado a dos tamanos');
    if (idProducto) productosUsados.add(idProducto);
    return {
      idVariante,
      nombreCorto,
      idProducto,
      orden: indice,
      agotado: entrada.agotado !== undefined ? booleano01(entrada.agotado) : (previa?.agotado ?? 0)
    };
  });

  const resolverVariante = (excepcion) => {
    if (excepcion.idVariante) {
      const idVariante = numeric(excepcion.idVariante, -1);
      const indice = variantes.findIndex((variante) => variante.idVariante === idVariante);
      if (indice < 0) throw httpError(400, 'Una regla por tamano apunta a un tamano que no esta en el producto');
      return indice;
    }
    const indice = numeric(excepcion.indiceVariante, -1);
    if (!Number.isInteger(indice) || indice < 0 || indice >= variantes.length) throw httpError(400, 'Una regla por tamano apunta a un tamano inexistente');
    return indice;
  };

  const gruposActuales = new Set((actual?.grupos || []).map((grupo) => grupo.idGrupoOpciones));
  const gruposUsados = new Set();
  const leerGrupo = db.prepare('SELECT idGrupoOpciones, nombre, tipo, activo FROM grupos_opciones WHERE idCompania = ? AND idGrupoOpciones = ?');
  const grupos = (Array.isArray(cuerpo.grupos) ? cuerpo.grupos : []).map((entrada, indice) => {
    const grupo = leerGrupo.get(idCompania, numeric(entrada.idGrupoOpciones, -1));
    if (!grupo) throw httpError(400, 'Uno de los grupos no existe en esta compania');
    if (!grupo.activo && !gruposActuales.has(grupo.idGrupoOpciones)) throw httpError(400, `El grupo "${grupo.nombre}" esta inactivo`);
    if (gruposUsados.has(grupo.idGrupoOpciones)) throw httpError(400, `El grupo "${grupo.nombre}" esta repetido`);
    gruposUsados.add(grupo.idGrupoOpciones);
    if (grupo.tipo === 'ADICIONES') {
      return { idGrupoOpciones: grupo.idGrupoOpciones, orden: indice, incluidas: 0, minimo: 0, permiteRepetir: 0, excepciones: [] };
    }
    const regla = (fuente, etiqueta) => {
      const incluidas = enteroNoNegativo(fuente.incluidas, `Las incluidas de "${grupo.nombre}"${etiqueta}`);
      const minimo = enteroNoNegativo(fuente.minimo ?? 0, `El minimo de "${grupo.nombre}"${etiqueta}`);
      if (incluidas < 1) throw httpError(400, `"${grupo.nombre}"${etiqueta} debe incluir al menos 1 opcion`);
      if (minimo > incluidas) throw httpError(400, `En "${grupo.nombre}"${etiqueta} el minimo no puede ser mayor que las incluidas`);
      return { incluidas, minimo };
    };
    const general = regla(entrada, '');
    const indicesUsados = new Set();
    const excepciones = [];
    for (const excepcion of Array.isArray(entrada.excepciones) ? entrada.excepciones : []) {
      const indiceVariante = resolverVariante(excepcion);
      if (indicesUsados.has(indiceVariante)) throw httpError(400, `"${grupo.nombre}" tiene dos reglas para el mismo tamano`);
      indicesUsados.add(indiceVariante);
      const especifica = regla(excepcion, ` en ${variantes[indiceVariante].nombreCorto || 'el tamano'}`);
      if (especifica.incluidas === general.incluidas && especifica.minimo === general.minimo) continue;
      excepciones.push({ indiceVariante, ...especifica });
    }
    return {
      idGrupoOpciones: grupo.idGrupoOpciones,
      orden: indice,
      ...general,
      permiteRepetir: booleano01(entrada.permiteRepetir),
      excepciones
    };
  });

  const recetaActual = new Set((actual?.receta || []).map((ingrediente) => ingrediente.idOpcion));
  const ingredientesUsados = new Set();
  const leerOpcion = db.prepare('SELECT idOpcion, nombre, tipo, activo FROM opciones_menu WHERE idCompania = ? AND idOpcion = ?');
  const receta = (Array.isArray(cuerpo.receta) ? cuerpo.receta : []).map((entrada, indice) => {
    const opcion = leerOpcion.get(idCompania, numeric(entrada.idOpcion, -1));
    if (!opcion) throw httpError(400, 'Uno de los ingredientes no existe en esta compania');
    if (opcion.tipo === 'ADICION') throw httpError(400, `"${opcion.nombre}" es una adicion y no puede ir en la receta base`);
    if (!opcion.activo && !recetaActual.has(opcion.idOpcion)) throw httpError(400, `"${opcion.nombre}" esta inactivo`);
    if (ingredientesUsados.has(opcion.idOpcion)) throw httpError(400, `"${opcion.nombre}" esta repetido en la receta`);
    ingredientesUsados.add(opcion.idOpcion);
    return { idOpcion: opcion.idOpcion, removible: entrada.removible === undefined ? 1 : booleano01(entrada.removible), orden: indice };
  });

  const orden = cuerpo.orden !== undefined && cuerpo.orden !== null
    ? enteroNoNegativo(cuerpo.orden, 'El orden')
    : (actual && actual.idCategoriaMenu === categoria.idCategoriaMenu
      ? actual.orden
      : db.prepare('SELECT COALESCE(MAX(orden) + 1, 0) AS siguiente FROM productos_menu WHERE idCompania = ? AND idCategoriaMenu = ?').get(idCompania, categoria.idCategoriaMenu).siguiente);

  return {
    nombre,
    idCategoriaMenu: categoria.idCategoriaMenu,
    descripcion: String(cuerpo.descripcion ?? '').trim(),
    orden,
    activo: cuerpo.activo === undefined ? (actual ? actual.activo : 1) : booleano01(cuerpo.activo),
    variantes,
    grupos,
    receta
  };
}

// Guarda el arbol normalizado. Las variantes conservan su id (D-05); grupos, reglas y receta se reemplazan.
// Debe llamarse dentro de una transaccion.
function guardarArbolProductoMenu(idCompania, idProductoMenu, arbol) {
  let id = idProductoMenu;
  try {
    if (id) {
      db.prepare(`
        UPDATE productos_menu SET idCategoriaMenu = ?, nombre = ?, descripcion = ?, orden = ?, activo = ?
        WHERE idCompania = ? AND idProductoMenu = ?
      `).run(arbol.idCategoriaMenu, arbol.nombre, arbol.descripcion, arbol.orden, arbol.activo, idCompania, id);
    } else {
      id = db.prepare(`
        INSERT INTO productos_menu (idCompania, idCategoriaMenu, nombre, descripcion, orden, activo, fechaRegistro)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(idCompania, arbol.idCategoriaMenu, arbol.nombre, arbol.descripcion, arbol.orden, arbol.activo, nowSql()).lastInsertRowid;
    }
  } catch (err) {
    if (esErrorUnico(err)) throw httpError(409, `Ya existe un producto del menu con el nombre "${arbol.nombre}"`, { code: 'NOMBRE_DUPLICADO' });
    throw err;
  }

  db.prepare('DELETE FROM productos_menu_grupos WHERE idProductoMenu = ?').run(id);
  db.prepare('DELETE FROM recetas_producto_menu WHERE idProductoMenu = ?').run(id);

  const conservadas = arbol.variantes.filter((variante) => variante.idVariante).map((variante) => variante.idVariante);
  db.prepare(`DELETE FROM variantes_producto_menu WHERE idProductoMenu = ? ${conservadas.length ? `AND idVariante NOT IN (${conservadas.map(() => '?').join(',')})` : ''}`)
    .run(id, ...conservadas);
  // Se liberan los productos antes de reasignarlos para no chocar con el indice unico al intercambiarlos.
  db.prepare('UPDATE variantes_producto_menu SET idProducto = NULL WHERE idProductoMenu = ?').run(id);
  const actualizarVariante = db.prepare('UPDATE variantes_producto_menu SET nombreCorto = ?, idProducto = ?, orden = ?, agotado = ? WHERE idVariante = ?');
  const insertarVariante = db.prepare(`
    INSERT INTO variantes_producto_menu (idCompania, idProductoMenu, idProducto, nombreCorto, orden, agotado)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const idsVariantes = arbol.variantes.map((variante) => {
    if (variante.idVariante) {
      actualizarVariante.run(variante.nombreCorto, variante.idProducto, variante.orden, variante.agotado, variante.idVariante);
      return variante.idVariante;
    }
    return insertarVariante.run(idCompania, id, variante.idProducto, variante.nombreCorto, variante.orden, variante.agotado).lastInsertRowid;
  });

  const insertarGrupo = db.prepare(`
    INSERT INTO productos_menu_grupos (idCompania, idProductoMenu, idGrupoOpciones, orden, incluidas, minimo, permiteRepetir)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const insertarExcepcion = db.prepare(`
    INSERT INTO productos_menu_grupo_variantes (idProductoMenuGrupo, idVariante, idCompania, incluidas, minimo)
    VALUES (?, ?, ?, ?, ?)
  `);
  for (const grupo of arbol.grupos) {
    const idProductoMenuGrupo = insertarGrupo.run(
      idCompania, id, grupo.idGrupoOpciones, grupo.orden, grupo.incluidas, grupo.minimo, grupo.permiteRepetir
    ).lastInsertRowid;
    for (const excepcion of grupo.excepciones) {
      insertarExcepcion.run(idProductoMenuGrupo, idsVariantes[excepcion.indiceVariante], idCompania, excepcion.incluidas, excepcion.minimo);
    }
  }

  const insertarIngrediente = db.prepare('INSERT INTO recetas_producto_menu (idProductoMenu, idOpcion, idCompania, removible, orden) VALUES (?, ?, ?, ?, ?)');
  for (const ingrediente of arbol.receta) insertarIngrediente.run(id, ingrediente.idOpcion, idCompania, ingrediente.removible, ingrediente.orden);
  return id;
}

// Precio "desde": el menor entre los tamanos enlazados no agotados (o entre todos si todos estan agotados).
function precioDesde(variantes) {
  const enlazadas = variantes.filter((variante) => variante.idProducto && variante.precio !== null && variante.precio !== undefined);
  const disponibles = enlazadas.filter((variante) => !variante.agotado);
  const base = disponibles.length ? disponibles : enlazadas;
  return base.length ? Math.min(...base.map((variante) => Number(variante.precio))) : null;
}

app.get('/api/menu/productos', (req, res) => {
  const idCompania = companiaId(req);
  const filtros = [];
  const params = [idCompania];
  if (req.query.incluirInactivos !== '1') filtros.push('AND pm.activo = 1');
  if (req.query.idCategoriaMenu) {
    filtros.push('AND pm.idCategoriaMenu = ?');
    params.push(numeric(req.query.idCategoriaMenu, -1));
  }
  const productos = db.prepare(`
    SELECT pm.*, c.nombre AS categoria, c.color, c.icono, c.orden AS ordenCategoria, c.activa AS categoriaActiva
    FROM productos_menu pm
    JOIN categorias_menu c ON c.idCategoriaMenu = pm.idCategoriaMenu
    WHERE pm.idCompania = ? ${filtros.join(' ')}
    ORDER BY c.orden, c.nombre COLLATE NOCASE, pm.orden, pm.nombre COLLATE NOCASE
  `).all(...params);
  const variantes = db.prepare(`
    SELECT v.idProductoMenu, v.idVariante, v.nombreCorto, v.idProducto, v.agotado, p.precioVenta AS precio
    FROM variantes_producto_menu v
    LEFT JOIN productos p ON p.idProducto = v.idProducto
    WHERE v.idCompania = ?
    ORDER BY v.orden
  `).all(idCompania);
  const cantidadGrupos = new Map(db.prepare(`
    SELECT idProductoMenu, COUNT(*) AS n FROM productos_menu_grupos WHERE idCompania = ? GROUP BY idProductoMenu
  `).all(idCompania).map((fila) => [fila.idProductoMenu, fila.n]));
  res.json(productos.map((producto) => {
    const propias = variantes.filter((variante) => variante.idProductoMenu === producto.idProductoMenu);
    return {
      ...producto,
      cantidadVariantes: propias.length,
      cantidadGrupos: cantidadGrupos.get(producto.idProductoMenu) || 0,
      variantes: propias.map(({ idProductoMenu, ...variante }) => variante),
      precioDesde: precioDesde(propias),
      completo: propias.length > 0 && propias.every((variante) => variante.idProducto)
    };
  }));
});

app.put('/api/menu/productos/orden', (req, res) => {
  const idCompania = companiaId(req);
  const idCategoriaMenu = numeric(req.body.idCategoriaMenu, -1);
  reordenar({
    tabla: 'productos_menu', id: 'idProductoMenu', idCompania, ids: req.body.ids,
    filtroSql: 'AND idCategoriaMenu = ?', filtroParams: [idCategoriaMenu]
  });
  res.json(db.prepare('SELECT * FROM productos_menu WHERE idCompania = ? AND idCategoriaMenu = ? ORDER BY orden').all(idCompania, idCategoriaMenu));
});

// Productos simples en lote (D-11): un producto del menu por cada producto existente, con un solo tamano.
app.post('/api/menu/productos/desde-productos', (req, res) => {
  const idCompania = companiaId(req);
  if (!Array.isArray(req.body.idProductos) || !req.body.idProductos.length) throw httpError(400, 'Selecciona al menos un producto');
  const categoria = db.prepare('SELECT idCategoriaMenu, activa FROM categorias_menu WHERE idCompania = ? AND idCategoriaMenu = ?')
    .get(idCompania, numeric(req.body.idCategoriaMenu, -1));
  if (!categoria || !categoria.activa) throw httpError(400, 'Elige una categoria activa de esta compania');
  const creados = [];
  const omitidos = [];
  db.transaction(() => {
    for (const valor of [...new Set(req.body.idProductos.map((item) => numeric(item, -1)))]) {
      const producto = db.prepare('SELECT idProducto, descripcion FROM productos WHERE idCompania = ? AND idProducto = ?').get(idCompania, valor);
      if (!producto) {
        omitidos.push({ idProducto: valor, motivo: 'El producto no existe en esta compania' });
        continue;
      }
      const nombre = producto.descripcion.trim().replace(/\s+/g, ' ');
      const existente = db.prepare('SELECT idProductoMenu FROM productos_menu WHERE idCompania = ? AND nombre = ? COLLATE NOCASE').get(idCompania, nombre);
      if (existente) {
        omitidos.push({ idProducto: valor, motivo: `Ya existe un producto del menu llamado "${nombre}"` });
        continue;
      }
      const arbol = validarArbolProductoMenu(idCompania, {
        nombre, idCategoriaMenu: categoria.idCategoriaMenu, variantes: [{ nombreCorto: '', idProducto: producto.idProducto }]
      }, null);
      creados.push({ idProductoMenu: guardarArbolProductoMenu(idCompania, null, arbol), nombre });
    }
  })();
  res.status(201).json({ creados, omitidos });
});

app.get('/api/menu/productos/:id', (req, res) => {
  const producto = leerProductoMenu(companiaId(req), numeric(req.params.id, -1));
  if (!producto) throw httpError(404, 'No se encontro el producto del menu');
  res.json(producto);
});

app.post('/api/menu/productos', (req, res) => {
  const idCompania = companiaId(req);
  const arbol = validarArbolProductoMenu(idCompania, req.body, null);
  const id = db.transaction(() => guardarArbolProductoMenu(idCompania, null, arbol))();
  res.status(201).json(leerProductoMenu(idCompania, id));
});

app.put('/api/menu/productos/:id', (req, res) => {
  const idCompania = companiaId(req);
  const actual = leerProductoMenu(idCompania, numeric(req.params.id, -1));
  if (!actual) throw httpError(404, 'No se encontro el producto del menu');
  const arbol = validarArbolProductoMenu(idCompania, req.body, actual);
  db.transaction(() => guardarArbolProductoMenu(idCompania, actual.idProductoMenu, arbol))();
  res.json(leerProductoMenu(idCompania, actual.idProductoMenu));
});

app.delete('/api/menu/productos/:id', (req, res) => {
  const idCompania = companiaId(req);
  const resultado = db.prepare('DELETE FROM productos_menu WHERE idCompania = ? AND idProductoMenu = ?').run(idCompania, numeric(req.params.id, -1));
  if (!resultado.changes) throw httpError(404, 'No se encontro el producto del menu');
  res.status(204).end();
});

// Copiar (D-09): mismos grupos, reglas, excepciones y receta; tamanos con el mismo nombre pero sin producto.
app.post('/api/menu/productos/:id/copiar', (req, res) => {
  const idCompania = companiaId(req);
  const origen = leerProductoMenu(idCompania, numeric(req.params.id, -1));
  if (!origen) throw httpError(404, 'No se encontro el producto del menu');
  const nombre = String(req.body.nombre ?? '').trim();
  if (!nombre) throw httpError(400, 'Escribe el nombre del producto nuevo');
  let idCategoriaMenu = origen.idCategoriaMenu;
  if (req.body.idCategoriaMenu) {
    const categoria = db.prepare('SELECT idCategoriaMenu, activa FROM categorias_menu WHERE idCompania = ? AND idCategoriaMenu = ?')
      .get(idCompania, numeric(req.body.idCategoriaMenu, -1));
    if (!categoria || !categoria.activa) throw httpError(400, 'Elige una categoria activa de esta compania');
    idCategoriaMenu = categoria.idCategoriaMenu;
  }
  const indicePorVariante = new Map(origen.variantes.map((variante, indice) => [variante.idVariante, indice]));
  const arbol = {
    nombre,
    idCategoriaMenu,
    descripcion: origen.descripcion,
    orden: db.prepare('SELECT COALESCE(MAX(orden) + 1, 0) AS siguiente FROM productos_menu WHERE idCompania = ? AND idCategoriaMenu = ?').get(idCompania, idCategoriaMenu).siguiente,
    activo: origen.activo,
    variantes: origen.variantes.map((variante, indice) => ({ idVariante: null, nombreCorto: variante.nombreCorto, idProducto: null, orden: indice, agotado: 0 })),
    grupos: origen.grupos.map((grupo, indice) => ({
      idGrupoOpciones: grupo.idGrupoOpciones,
      orden: indice,
      incluidas: grupo.incluidas,
      minimo: grupo.minimo,
      permiteRepetir: grupo.permiteRepetir,
      excepciones: grupo.excepciones.map((excepcion) => ({
        indiceVariante: indicePorVariante.get(excepcion.idVariante), incluidas: excepcion.incluidas, minimo: excepcion.minimo
      }))
    })),
    receta: origen.receta.map((ingrediente, indice) => ({ idOpcion: ingrediente.idOpcion, removible: ingrediente.removible, orden: indice }))
  };
  const id = db.transaction(() => guardarArbolProductoMenu(idCompania, null, arbol))();
  res.status(201).json(leerProductoMenu(idCompania, id));
});

// Agotado de un tamano (RF-08, D-06).
app.patch('/api/menu/variantes/:id/agotado', (req, res) => {
  const idCompania = companiaId(req);
  const resultado = db.prepare('UPDATE variantes_producto_menu SET agotado = ? WHERE idCompania = ? AND idVariante = ?')
    .run(booleano01(req.body.agotado), idCompania, numeric(req.params.id, -1));
  if (!resultado.changes) throw httpError(404, 'No se encontro el tamano');
  res.json(db.prepare('SELECT * FROM variantes_producto_menu WHERE idVariante = ?').get(numeric(req.params.id, -1)));
});

// --- Carta resuelta (D-10): lo que vera el vendedor en la toma de pedido (001) y la vista previa (RF-10) ---

function construirCarta(idCompania, { incluirAgotados = false } = {}) {
  const visible = (registro) => incluirAgotados || !registro.agotado;
  const categorias = db.prepare('SELECT idCategoriaMenu, nombre, color, icono FROM categorias_menu WHERE idCompania = ? AND activa = 1 ORDER BY orden, nombre COLLATE NOCASE').all(idCompania);
  const productos = db.prepare('SELECT idProductoMenu, idCategoriaMenu, nombre, descripcion FROM productos_menu WHERE idCompania = ? AND activo = 1 ORDER BY orden, nombre COLLATE NOCASE').all(idCompania);
  const variantes = db.prepare(`
    SELECT v.idProductoMenu, v.idVariante, v.nombreCorto, v.idProducto, v.agotado, p.precioVenta AS precio, p.descripcion AS producto
    FROM variantes_producto_menu v LEFT JOIN productos p ON p.idProducto = v.idProducto
    WHERE v.idCompania = ? ORDER BY v.orden, v.idVariante
  `).all(idCompania);
  const asignaciones = db.prepare(`
    SELECT pg.idProductoMenuGrupo, pg.idProductoMenu, pg.idGrupoOpciones, pg.incluidas, pg.minimo, pg.permiteRepetir, g.nombre, g.tipo
    FROM productos_menu_grupos pg JOIN grupos_opciones g ON g.idGrupoOpciones = pg.idGrupoOpciones
    WHERE pg.idCompania = ? AND g.activo = 1 ORDER BY pg.orden, pg.idProductoMenuGrupo
  `).all(idCompania);
  const excepciones = db.prepare('SELECT idProductoMenuGrupo, idVariante, incluidas, minimo FROM productos_menu_grupo_variantes WHERE idCompania = ?').all(idCompania);
  const opcionesGrupo = opcionesDeGrupos(idCompania);
  const recetas = db.prepare(`
    SELECT r.idProductoMenu, r.idOpcion, o.nombre, r.removible, o.agotado
    FROM recetas_producto_menu r JOIN opciones_menu o ON o.idOpcion = r.idOpcion
    WHERE r.idCompania = ? AND o.activo = 1 ORDER BY r.orden, o.nombre COLLATE NOCASE
  `).all(idCompania);

  const armarProducto = (producto) => {
    const todas = variantes.filter((variante) => variante.idProductoMenu === producto.idProductoMenu);
    if (!todas.length || todas.some((variante) => !variante.idProducto)) return null; // incompleto (D-09)
    const ofrecidas = todas.filter(visible);
    if (!ofrecidas.length) return null;
    const pasos = [];
    if (ofrecidas.length > 1) pasos.push({ tipo: 'VARIANTE' });
    const propias = asignaciones.filter((asignacion) => asignacion.idProductoMenu === producto.idProductoMenu);
    for (const asignacion of propias.filter((item) => item.tipo === 'SELECCION')) {
      const opciones = (opcionesGrupo.get(asignacion.idGrupoOpciones) || [])
        .filter((opcion) => opcion.activo && visible(opcion))
        .map(({ idOpcion, nombre, sabor, agotado }) => ({ idOpcion, nombre, sabor, agotado }));
      if (!opciones.length) continue;
      const reglas = {};
      for (const variante of ofrecidas) {
        const excepcion = excepciones.find((item) => item.idProductoMenuGrupo === asignacion.idProductoMenuGrupo && item.idVariante === variante.idVariante);
        reglas[variante.idVariante] = excepcion
          ? { incluidas: excepcion.incluidas, minimo: excepcion.minimo }
          : { incluidas: asignacion.incluidas, minimo: asignacion.minimo };
      }
      pasos.push({
        tipo: 'SELECCION', idGrupoOpciones: asignacion.idGrupoOpciones, nombre: asignacion.nombre,
        permiteRepetir: Boolean(asignacion.permiteRepetir), reglas, opciones
      });
    }
    const ingredientes = recetas
      .filter((ingrediente) => ingrediente.idProductoMenu === producto.idProductoMenu)
      .map(({ idOpcion, nombre, removible, agotado }) => ({ idOpcion, nombre, removible: Boolean(removible), agotado }));
    if (ingredientes.some((ingrediente) => ingrediente.removible)) pasos.push({ tipo: 'RECETA', ingredientes });
    const gruposAdiciones = propias.filter((item) => item.tipo === 'ADICIONES').map((asignacion) => ({
      idGrupoOpciones: asignacion.idGrupoOpciones,
      nombre: asignacion.nombre,
      opciones: (opcionesGrupo.get(asignacion.idGrupoOpciones) || [])
        .filter((opcion) => opcion.activo && opcion.idProducto && visible(opcion))
        .map(({ idOpcion, nombre, tipo, sabor, idProducto, precio, agotado }) => ({ idOpcion, nombre, tipo, sabor, idProducto, precio, agotado }))
    })).filter((grupo) => grupo.opciones.length);
    if (gruposAdiciones.length) pasos.push({ tipo: 'ADICIONES', grupos: gruposAdiciones });
    return {
      idProductoMenu: producto.idProductoMenu,
      nombre: producto.nombre,
      descripcion: producto.descripcion,
      precioDesde: precioDesde(ofrecidas),
      simple: pasos.length === 0,
      variantes: ofrecidas.map(({ idVariante, nombreCorto, idProducto, producto: descripcion, precio, agotado }) => ({
        idVariante, nombreCorto, idProducto, producto: descripcion, precio, agotado
      })),
      ingredientes,
      pasos
    };
  };

  return {
    categorias: categorias.map((categoria) => ({
      ...categoria,
      productos: productos
        .filter((producto) => producto.idCategoriaMenu === categoria.idCategoriaMenu)
        .map(armarProducto)
        .filter(Boolean)
    })).filter((categoria) => categoria.productos.length)
  };
}

app.get('/api/menu/carta', (req, res) => {
  res.json(construirCarta(companiaId(req), { incluirAgotados: req.query.incluirAgotados === '1' }));
});

// ============================================================================
// Feature 001: toma de pedido guiada (design 001).
// El navegador envia solo identificadores y cantidades; aqui se valida todo contra la carta vigente
// (la misma de /api/menu/carta) y se calculan los precios (D-04). La venta queda con los mismos
// renglones que una venta normal: el tamano y una fila por adicion (D-01), agrupados en items_pedido.
// ============================================================================

const MAX_NOTA_ITEM = 200;

// Texto legible de un producto armado (design 001 §6.4).
function resumenItemPedido(detalle, nota = '') {
  const partes = [];
  if (detalle.variante) partes.push(detalle.variante);
  for (const seleccion of detalle.selecciones || []) {
    if (!seleccion.opciones.length) continue;
    const opciones = seleccion.opciones.map((opcion) => (opcion.cantidad > 1 ? `${opcion.nombre} ×${opcion.cantidad}` : opcion.nombre));
    partes.push(`${seleccion.grupo}: ${opciones.join(', ')}`);
  }
  if (detalle.sinIngredientes?.length) partes.push(`Sin ${detalle.sinIngredientes.map((ingrediente) => ingrediente.nombre.toLowerCase()).join(', ')}`);
  for (const adicion of detalle.adiciones || []) partes.push(`+ ${adicion.nombre}${adicion.cantidad > 1 ? ` ×${adicion.cantidad}` : ''}`);
  if (nota) partes.push(`Nota: ${nota}`);
  return partes.join(' · ');
}

// Indice de la carta por producto del menu.
function indiceCarta(carta) {
  return new Map(carta.categorias.flatMap((categoria) => categoria.productos).map((producto) => [producto.idProductoMenu, producto]));
}

// Valida un producto armado contra la carta y devuelve el item normalizado con sus renglones
// (design 001 §6.1 a §6.3). Los problemas por configuracion cambiada van en `desactualizado` (409);
// los de reglas incumplidas, en `invalido` (400).
function resolverItemPedido(productosCarta, entrada, indice) {
  const desactualizado = [];
  const invalido = [];
  const etiqueta = `Producto ${indice + 1}`;
  const producto = productosCarta.get(numeric(entrada?.idProductoMenu, -1));
  if (!producto) {
    desactualizado.push(`${etiqueta}: ya no esta disponible en el menu`);
    return { desactualizado, invalido };
  }
  const nombre = producto.nombre;

  let variante = null;
  if (producto.variantes.length === 1 && (!entrada.idVariante || numeric(entrada.idVariante) === producto.variantes[0].idVariante)) {
    variante = producto.variantes[0];
  } else {
    variante = producto.variantes.find((item) => item.idVariante === numeric(entrada.idVariante, -1));
    if (!variante) desactualizado.push(`${nombre}: el tamano elegido ya no esta disponible`);
  }

  const cantidad = Number(entrada.cantidad ?? 1);
  if (!Number.isInteger(cantidad) || cantidad < 1 || cantidad > 99) invalido.push(`${nombre}: la cantidad debe ser un entero entre 1 y 99`);
  const nota = String(entrada.nota ?? '').trim();
  if (nota.length > MAX_NOTA_ITEM) invalido.push(`${nombre}: la nota supera ${MAX_NOTA_ITEM} caracteres`);
  if (!variante) return { desactualizado, invalido };

  // Opciones a elegir (SELECCION).
  const pasosSeleccion = producto.pasos.filter((paso) => paso.tipo === 'SELECCION');
  const seleccionesEntrada = Array.isArray(entrada.selecciones) ? entrada.selecciones : [];
  for (const seleccion of seleccionesEntrada) {
    if (!pasosSeleccion.some((paso) => paso.idGrupoOpciones === numeric(seleccion.idGrupoOpciones, -1))) {
      desactualizado.push(`${nombre}: un grupo de opciones ya no aplica a este producto`);
    }
  }
  const selecciones = [];
  for (const paso of pasosSeleccion) {
    const regla = paso.reglas[variante.idVariante] || { incluidas: 0, minimo: 0 };
    const ids = (seleccionesEntrada.find((seleccion) => numeric(seleccion.idGrupoOpciones, -1) === paso.idGrupoOpciones)?.opciones || [])
      .map((valor) => numeric(valor, -1));
    if (ids.length < regla.minimo) invalido.push(`${nombre}: en ${paso.nombre} elige al menos ${regla.minimo}`);
    if (ids.length > regla.incluidas) invalido.push(`${nombre}: en ${paso.nombre} se incluyen maximo ${regla.incluidas}; lo demas va como adicion`);
    const conteo = new Map();
    for (const idOpcion of ids) conteo.set(idOpcion, (conteo.get(idOpcion) || 0) + 1);
    const opciones = [];
    for (const [idOpcion, veces] of conteo) {
      const opcion = paso.opciones.find((item) => item.idOpcion === idOpcion);
      if (!opcion) {
        desactualizado.push(`${nombre}: una opcion de ${paso.nombre} ya no esta disponible`);
        continue;
      }
      if (veces > 1 && !paso.permiteRepetir) invalido.push(`${nombre}: en ${paso.nombre} no se puede repetir ${opcion.nombre}`);
      opciones.push({ idOpcion, nombre: opcion.nombre, cantidad: veces });
    }
    selecciones.push({ idGrupoOpciones: paso.idGrupoOpciones, grupo: paso.nombre, opciones });
  }

  // Ingredientes quitados (receta base).
  const sinIngredientes = [];
  for (const valor of Array.isArray(entrada.sinIngredientes) ? entrada.sinIngredientes : []) {
    const ingrediente = producto.ingredientes.find((item) => item.idOpcion === numeric(valor, -1));
    if (!ingrediente) desactualizado.push(`${nombre}: un ingrediente ya no esta en la receta`);
    else if (!ingrediente.removible) invalido.push(`${nombre}: ${ingrediente.nombre} no se puede quitar`);
    else if (!sinIngredientes.some((item) => item.idOpcion === ingrediente.idOpcion)) sinIngredientes.push({ idOpcion: ingrediente.idOpcion, nombre: ingrediente.nombre });
  }

  // Adiciones (se cobran con el precio de su producto).
  const adicionesDisponibles = (producto.pasos.find((paso) => paso.tipo === 'ADICIONES')?.grupos || []).flatMap((grupo) => grupo.opciones);
  const adiciones = [];
  for (const item of Array.isArray(entrada.adiciones) ? entrada.adiciones : []) {
    const opcion = adicionesDisponibles.find((disponible) => disponible.idOpcion === numeric(item.idOpcion, -1));
    const cantidadAdicion = Number(item.cantidad ?? 1);
    if (!opcion) {
      desactualizado.push(`${nombre}: una adicion ya no esta disponible`);
      continue;
    }
    if (!Number.isInteger(cantidadAdicion) || cantidadAdicion < 1 || cantidadAdicion > 20) {
      invalido.push(`${nombre}: la cantidad de ${opcion.nombre} no es valida`);
      continue;
    }
    if (adiciones.some((adicion) => adicion.idOpcion === opcion.idOpcion)) {
      invalido.push(`${nombre}: ${opcion.nombre} esta repetida`);
      continue;
    }
    adiciones.push({ idOpcion: opcion.idOpcion, nombre: opcion.nombre, idProducto: opcion.idProducto, precio: Number(opcion.precio), cantidad: cantidadAdicion });
  }

  if (desactualizado.length || invalido.length) return { desactualizado, invalido };

  const precioUnitario = Number(variante.precio) + adiciones.reduce((suma, adicion) => suma + adicion.precio * adicion.cantidad, 0);
  const detalle = {
    idProductoMenu: producto.idProductoMenu,
    idVariante: variante.idVariante,
    producto: nombre,
    variante: producto.variantes.length > 1 ? variante.nombreCorto : '',
    idProducto: variante.idProducto,
    precioVariante: Number(variante.precio),
    selecciones,
    sinIngredientes,
    adiciones
  };
  return {
    desactualizado,
    invalido,
    item: {
      idProductoMenu: producto.idProductoMenu,
      idVariante: variante.idVariante,
      nombre,
      variante: detalle.variante,
      cantidad,
      precioUnitario,
      total: precioUnitario * cantidad,
      detalle,
      resumen: resumenItemPedido(detalle, ''),
      nota
    }
  };
}

// Renglones de productos_vendidos de un item (design 001 §6.3).
function renglonesDeItem(item, productosPorId) {
  const principal = productosPorId.get(item.detalle.idProducto);
  const renglones = [{
    producto: principal,
    descripcion: principal.descripcion,
    precioVenta: item.detalle.precioVariante,
    cantidadVendida: item.cantidad,
    nota: resumenItemPedido(item.detalle, item.nota)
  }];
  for (const adicion of item.detalle.adiciones) {
    const producto = productosPorId.get(adicion.idProducto);
    // D-03: si la opcion se cobra con un producto de otro nombre, la descripcion lleva ambos.
    const mismaCosa = normalizarDescripcion(producto.descripcion) === normalizarDescripcion(adicion.nombre);
    adicion.descripcion = mismaCosa ? producto.descripcion : `${producto.descripcion} · ${adicion.nombre}`;
    renglones.push({
      producto,
      descripcion: adicion.descripcion,
      precioVenta: adicion.precio,
      cantidadVendida: adicion.cantidad * item.cantidad,
      nota: ''
    });
  }
  return renglones;
}

// Valida todos los items, comprueba existencias y escribe items y renglones de la venta.
// Debe llamarse dentro de una transaccion. Devuelve el monto.
function escribirItemsPedido(idCompania, idVenta, itemsEntrada) {
  if (!Array.isArray(itemsEntrada) || !itemsEntrada.length) throw httpError(400, 'El pedido no tiene productos');
  const productosCarta = indiceCarta(construirCarta(idCompania));
  const resueltos = itemsEntrada.map((entrada, indice) => ({ indice, ...resolverItemPedido(productosCarta, entrada, indice) }));
  const desactualizados = resueltos.flatMap((resuelto) => resuelto.desactualizado.map((mensaje) => ({ indice: resuelto.indice, mensaje })));
  if (desactualizados.length) {
    throw httpError(409, 'El menu cambio mientras se armaba el pedido. Revisa los productos marcados.', {
      code: 'CARTA_DESACTUALIZADA', problemas: desactualizados
    });
  }
  const invalidos = resueltos.flatMap((resuelto) => resuelto.invalido.map((mensaje) => ({ indice: resuelto.indice, mensaje })));
  if (invalidos.length) throw httpError(400, invalidos.map((problema) => problema.mensaje).join('. '), { code: 'PEDIDO_INVALIDO', problemas: invalidos });

  const items = resueltos.map((resuelto) => resuelto.item);
  const idsProducto = [...new Set(items.flatMap((item) => [item.detalle.idProducto, ...item.detalle.adiciones.map((adicion) => adicion.idProducto)]))];
  const productosPorId = new Map(db.prepare(`SELECT * FROM productos WHERE idCompania = ? AND idProducto IN (${idsProducto.map(() => '?').join(',')})`)
    .all(idCompania, ...idsProducto).map((producto) => [producto.idProducto, producto]));
  const renglonesPorItem = items.map((item) => renglonesDeItem(item, productosPorId));

  // D-06: existencia sumada por producto en todo el pedido.
  const requerido = new Map();
  for (const renglon of renglonesPorItem.flat()) {
    requerido.set(renglon.producto.idProducto, (requerido.get(renglon.producto.idProducto) || 0) + renglon.cantidadVendida);
  }
  for (const [idProducto, cantidad] of requerido) {
    const producto = productosPorId.get(idProducto);
    if (producto.existencia < cantidad) {
      throw httpError(400, `Existencia insuficiente para ${producto.descripcion} (hay ${producto.existencia}, se necesitan ${cantidad}). Ajusta su existencia en Productos.`, {
        code: 'EXISTENCIA_INSUFICIENTE', idProducto, descripcion: producto.descripcion
      });
    }
  }

  const insertarItem = db.prepare(`
    INSERT INTO items_pedido (idCompania, idVenta, orden, idProductoMenu, idVariante, nombre, variante, cantidad, precioUnitario, total, detalle, resumen, nota)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertarRenglon = db.prepare(`
    INSERT INTO productos_vendidos (
      idProducto, codigoBarras, idVenta, descripcion, precioCompra,
      precioVenta, precioVentaOriginal, cantidadVendida, nota, idLineaProducto, idItemPedido
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const descontar = db.prepare('UPDATE productos SET existencia = existencia - ? WHERE idProducto = ?');
  let monto = 0;
  items.forEach((item, indice) => {
    const idItemPedido = insertarItem.run(
      idCompania, idVenta, indice, item.idProductoMenu, item.idVariante, item.nombre, item.variante, item.cantidad,
      item.precioUnitario, item.total, JSON.stringify(item.detalle), item.resumen, item.nota
    ).lastInsertRowid;
    for (const renglon of renglonesPorItem[indice]) {
      insertarRenglon.run(
        renglon.producto.idProducto, renglon.producto.codigoBarras, idVenta, renglon.descripcion, renglon.producto.precioCompra,
        renglon.precioVenta, renglon.precioVenta, renglon.cantidadVendida, renglon.nota, renglon.producto.idLineaProducto ?? null, idItemPedido
      );
      descontar.run(renglon.cantidadVendida, renglon.producto.idProducto);
      monto += renglon.precioVenta * renglon.cantidadVendida;
    }
  });
  const totalItems = items.reduce((suma, item) => suma + item.total, 0);
  if (Math.abs(totalItems - monto) > 0.001) throw new Error(`Descuadre interno del pedido: items ${totalItems} vs renglones ${monto}`);
  return monto;
}

// Devuelve existencias y borra renglones e items de una venta (para editarla). Dentro de una transaccion.
function deshacerRenglonesVenta(idVenta) {
  const devolver = db.prepare('UPDATE productos SET existencia = existencia + ? WHERE idProducto = ?');
  for (const renglon of db.prepare('SELECT idProducto, cantidadVendida FROM productos_vendidos WHERE idVenta = ?').all(idVenta)) {
    devolver.run(renglon.cantidadVendida, renglon.idProducto);
  }
  db.prepare('DELETE FROM productos_vendidos WHERE idVenta = ?').run(idVenta);
  db.prepare('DELETE FROM items_pedido WHERE idVenta = ?').run(idVenta);
}

function clienteDelPedido(idCompania, valor) {
  if (valor) {
    const cliente = db.prepare('SELECT idCliente FROM clientes WHERE idCompania = ? AND idCliente = ?').get(idCompania, numeric(valor, -1));
    if (!cliente) throw httpError(400, 'El cliente no existe en esta compania');
    return cliente.idCliente;
  }
  // Mostrador por defecto (mismo criterio que Ventas: el cliente 1, o el primero de la compania).
  const cliente = db.prepare('SELECT idCliente FROM clientes WHERE idCompania = ? ORDER BY (idCliente = 1) DESC, idCliente LIMIT 1').get(idCompania);
  if (!cliente) throw httpError(400, 'La compania no tiene clientes; crea "Mostrador" en Clientes');
  return cliente.idCliente;
}

function nombreLlamadoValido(valor) {
  const nombre = String(valor ?? '').trim().replace(/\s+/g, ' ');
  if (nombre.length > 40) throw httpError(400, 'El nombre de llamado admite maximo 40 caracteres');
  return nombre;
}

// Items de varias ventas, agrupados por idVenta (para detalle de Ventas y cocina).
function itemsDeVentas(idsVenta) {
  const porVenta = new Map(idsVenta.map((id) => [id, []]));
  if (!idsVenta.length) return porVenta;
  const filas = db.prepare(`
    SELECT idItemPedido, idVenta, orden, idProductoMenu, idVariante, nombre, variante, cantidad, precioUnitario, total, resumen, nota, detalle
    FROM items_pedido WHERE idVenta IN (${idsVenta.map(() => '?').join(',')}) ORDER BY idVenta, orden
  `).all(...idsVenta);
  for (const fila of filas) {
    const { detalle, ...item } = fila;
    porVenta.get(fila.idVenta)?.push({ ...item, detalle: JSON.parse(detalle) });
  }
  return porVenta;
}

// Item guardado -> entrada editable de la pantalla guiada (D-08).
function entradaDesdeItem(item) {
  const detalle = item.detalle;
  return {
    idProductoMenu: detalle.idProductoMenu,
    idVariante: detalle.idVariante,
    cantidad: item.cantidad,
    nota: item.nota,
    selecciones: detalle.selecciones.map((seleccion) => ({
      idGrupoOpciones: seleccion.idGrupoOpciones,
      opciones: seleccion.opciones.flatMap((opcion) => Array(opcion.cantidad).fill(opcion.idOpcion))
    })),
    sinIngredientes: detalle.sinIngredientes.map((ingrediente) => ingrediente.idOpcion),
    adiciones: detalle.adiciones.map((adicion) => ({ idOpcion: adicion.idOpcion, cantidad: adicion.cantidad })),
    nombre: item.nombre,
    variante: item.variante,
    resumen: item.resumen,
    precioUnitario: item.precioUnitario,
    total: item.total
  };
}

function ventaGuiada(idCompania, idVenta) {
  const venta = db.prepare(`
    SELECT v.idVenta, v.idCliente, c.nombreCompleto AS cliente, v.nombreLlamado, v.monto, v.pago, v.estadoPago, v.origen, v.fecha
    FROM ventas_contado v JOIN clientes c ON c.idCliente = v.idCliente
    WHERE v.idCompania = ? AND v.idVenta = ?
  `).get(idCompania, idVenta);
  if (!venta) throw httpError(404, 'Pedido no encontrado');
  if (venta.origen !== 'GUIADA') throw httpError(409, 'Esta venta no se registro en la toma de pedido guiada', { code: 'VENTA_NO_GUIADA' });
  const items = itemsDeVentas([venta.idVenta]).get(venta.idVenta).map(entradaDesdeItem);
  const pagos = db.prepare(`
    SELECT pv.idPagoVenta, pv.idMedioPago, mp.nombre AS medioPago, pv.monto, pv.referencia
    FROM pagos_ventas pv JOIN medios_pago mp ON mp.idMedioPago = pv.idMedioPago WHERE pv.idVenta = ? ORDER BY pv.idPagoVenta
  `).all(venta.idVenta);
  return { ...venta, items, pagos };
}

app.post('/api/pedidos-guiados', (req, res) => {
  const idCompania = companiaId(req);
  const resultado = db.transaction(() => {
    const idCliente = clienteDelPedido(idCompania, req.body.idCliente);
    const nombreLlamado = nombreLlamadoValido(req.body.nombreLlamado);
    // Como en Ventas: la fecha de la venta es solo el dia (00:00:00) y fechaRegistro el momento exacto.
    const fecha = req.body.fecha ? normalizeDateTimeInput(req.body.fecha) : `${nowSql().slice(0, 10)} 00:00:00`;
    const idVenta = db.prepare(`
      INSERT INTO ventas_contado (idCompania, monto, pago, estadoPago, fecha, fechaRegistro, idCliente, idUsuario, origen, nombreLlamado)
      VALUES (?, 0, 0, 'PENDIENTE', ?, ?, ?, ?, 'GUIADA', ?)
    `).run(idCompania, fecha, nowSql(), idCliente, req.usuario.idUsuario, nombreLlamado).lastInsertRowid;
    const monto = escribirItemsPedido(idCompania, idVenta, req.body.items);

    // D-05: cobro igual que en Ventas.
    const pagoAplicado = ajustarPagosAlMonto(normalizarPagos(req.body.pagos, 0), monto);
    const insertarPago = db.prepare('INSERT INTO pagos_ventas (idVenta, idMedioPago, monto, referencia) VALUES (?, ?, ?, ?)');
    for (const pago of pagoAplicado.pagos) {
      const medio = db.prepare('SELECT idMedioPago FROM medios_pago WHERE idMedioPago = ? AND activo = 1 AND (idCompania = ? OR idCompania IS NULL)').get(pago.idMedioPago, idCompania);
      if (!medio) throw httpError(400, `Medio de pago ${pago.idMedioPago} no disponible`);
      insertarPago.run(idVenta, pago.idMedioPago, numeric(pago.monto), pago.referencia || null);
    }
    db.prepare('UPDATE ventas_contado SET monto = ?, pago = ?, estadoPago = ? WHERE idVenta = ?')
      .run(monto, pagoAplicado.pago, estadoPagoDesdeMontos(monto, pagoAplicado.pago), idVenta);
    return { idVenta, cambio: pagoAplicado.cambio };
  })();
  res.status(201).json({ ...ventaGuiada(idCompania, resultado.idVenta), cambio: resultado.cambio });
});

app.get('/api/pedidos-guiados/:id', (req, res) => {
  res.json(ventaGuiada(companiaId(req), numeric(req.params.id, -1)));
});

app.put('/api/pedidos-guiados/:id', (req, res) => {
  const idCompania = companiaId(req);
  const idVenta = numeric(req.params.id, -1);
  db.transaction(() => {
    const actual = ventaGuiada(idCompania, idVenta);
    const idCliente = req.body.idCliente !== undefined ? clienteDelPedido(idCompania, req.body.idCliente) : actual.idCliente;
    const nombreLlamado = req.body.nombreLlamado !== undefined ? nombreLlamadoValido(req.body.nombreLlamado) : actual.nombreLlamado;
    deshacerRenglonesVenta(idVenta);
    const monto = escribirItemsPedido(idCompania, idVenta, req.body.items);
    // D-08: los pagos no se tocan; si el total queda por debajo de lo pagado, no se guarda.
    if (actual.pago > monto + 0.001) {
      throw httpError(409, `El pedido quedaria en ${monto} y ya hay ${actual.pago} pagado. Ajusta los pagos en Ventas antes de bajar el total.`, {
        code: 'REQUIERE_DEVOLUCION', pagoActual: actual.pago, nuevoTotal: monto
      });
    }
    db.prepare('UPDATE ventas_contado SET monto = ?, estadoPago = ?, idCliente = ?, nombreLlamado = ? WHERE idVenta = ?')
      .run(monto, estadoPagoDesdeMontos(monto, actual.pago), idCliente, nombreLlamado, idVenta);
  })();
  res.json(ventaGuiada(idCompania, idVenta));
});

app.get('/api/companias', (req, res) => {
  res.json(db.prepare('SELECT * FROM companias WHERE activa = 1 ORDER BY nombre').all());
});

app.post('/api/companias', (req, res) => {
  requireFields(req.body, ['nombre']);
  const crear = db.transaction(() => {
    const result = db.prepare('INSERT INTO companias (nombre, activa) VALUES (?, 1)').run(req.body.nombre);
    const idCompania = result.lastInsertRowid;
    db.prepare('INSERT INTO clientes (idCompania, nombreCompleto, numeroTelefono) VALUES (?, ?, ?)').run(idCompania, 'Mostrador', '0000000000');
    db.prepare('INSERT INTO empresa (idCompania, nombre, direccion, telefono, mensajePersonal) VALUES (?, ?, ?, ?, ?)').run(idCompania, '', '', '', '');
    for (const medio of ['Efectivo', 'Tarjeta', 'Transferencia', 'Nequi']) {
      db.prepare('INSERT OR IGNORE INTO medios_pago (idCompania, nombre, activo) VALUES (?, ?, 1)').run(idCompania, medio);
    }
    return idCompania;
  });
  const idCompania = crear();
  res.status(201).json(db.prepare('SELECT * FROM companias WHERE idCompania = ?').get(idCompania));
});

app.post('/api/login', (req, res) => {
  requireFields(req.body, ['nombre', 'contrasena']);
  const registro = db.prepare('SELECT idUsuario, nombre, contrasena FROM usuarios WHERE nombre = ?').get(req.body.nombre);
  if (!registro || !verifyPassword(req.body.contrasena, registro.contrasena)) {
    return res.status(401).json({ error: 'Usuario o contrasena invalidos' });
  }
  const usuario = { idUsuario: registro.idUsuario, nombre: registro.nombre };
  const permisos = db.prepare(`
    SELECT p.clave, p.descripcion
    FROM permisos p
    INNER JOIN permisos_usuarios pu ON pu.idPermiso = p.idPermiso
    WHERE pu.idUsuario = ?
    ORDER BY p.clave
  `).all(usuario.idUsuario);
  res.json({ usuario, permisos, token: createToken(usuario.idUsuario, authSecret) });
});

app.get('/api/productos', (req, res) => {
  const q = `%${req.query.q || ''}%`;
  const productos = db.prepare(`
    SELECT p.*, l.nombre AS lineaProducto, l.activa AS lineaActiva
    FROM productos p
    LEFT JOIN lineas_producto l ON l.idLineaProducto = p.idLineaProducto
    WHERE p.idCompania = ? AND (p.descripcion LIKE ? OR p.codigoBarras LIKE ?)
    ORDER BY p.descripcion
  `).all(companiaId(req), q, q);
  res.json(productos);
});

app.get('/api/productos/stock/:cantidad', (req, res) => {
  res.json(db.prepare('SELECT * FROM productos WHERE idCompania = ? AND existencia <= ? ORDER BY existencia ASC').all(companiaId(req), numeric(req.params.cantidad)));
});

app.get('/api/productos/siguiente-codigo', (req, res) => {
  res.json({ codigoBarras: siguienteCodigoProducto(companiaId(req)) });
});

app.get('/api/productos/codigo/:codigo', (req, res) => {
  const producto = db.prepare('SELECT * FROM productos WHERE idCompania = ? AND (codigoBarras = ? OR idProducto = ?)').get(companiaId(req), req.params.codigo, numeric(req.params.codigo, -1));
  if (!producto) return res.status(404).json({ error: 'Producto no encontrado' });
  res.json(producto);
});

app.post('/api/productos', (req, res) => {
  requireFields(req.body, ['descripcion', 'precioCompra', 'precioVenta', 'existencia', 'stock']);
  const codigoBarras = validarCodigoProductoDisponible(companiaId(req), req.body.codigoBarras);
  const idLinea = validarLineaProducto(companiaId(req), req.body.idLineaProducto);
  const result = db.prepare(`
    INSERT INTO productos (idCompania, codigoBarras, descripcion, precioCompra, precioVenta, existencia, stock, idLineaProducto)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    companiaId(req),
    codigoBarras,
    req.body.descripcion,
    numeric(req.body.precioCompra),
    numeric(req.body.precioVenta),
    numeric(req.body.existencia),
    numeric(req.body.stock),
    idLinea
  );
  res.status(201).json(db.prepare('SELECT * FROM productos WHERE idCompania = ? AND idProducto = ?').get(companiaId(req), result.lastInsertRowid));
});

app.put('/api/productos/:id', (req, res) => {
  requireFields(req.body, ['descripcion', 'precioCompra', 'precioVenta', 'existencia', 'stock']);
  const codigoBarras = validarCodigoProductoDisponible(companiaId(req), req.body.codigoBarras, numeric(req.params.id));
  const productoActual = db.prepare('SELECT idLineaProducto FROM productos WHERE idCompania = ? AND idProducto = ?').get(companiaId(req), req.params.id);
  if (!productoActual) throw httpError(404, 'Producto no encontrado');
  const cambiaLinea = req.body.idLineaProducto !== undefined;
  const idLinea = cambiaLinea ? validarLineaProducto(companiaId(req), req.body.idLineaProducto, productoActual.idLineaProducto) : null;
  db.transaction(() => {
    db.prepare(`
      UPDATE productos
      SET codigoBarras = ?, descripcion = ?, precioCompra = ?, precioVenta = ?, existencia = ?, stock = ?
      WHERE idCompania = ? AND idProducto = ?
    `).run(
      codigoBarras,
      req.body.descripcion,
      numeric(req.body.precioCompra),
      numeric(req.body.precioVenta),
      numeric(req.body.existencia),
      numeric(req.body.stock),
      companiaId(req),
      req.params.id
    );
    if (cambiaLinea && idLinea !== productoActual.idLineaProducto) {
      asignarLineaAProductos(companiaId(req), idLinea, [req.params.id]);
    }
  })();
  res.json(db.prepare('SELECT * FROM productos WHERE idCompania = ? AND idProducto = ?').get(companiaId(req), req.params.id));
});

app.delete('/api/productos/:id', (req, res) => {
  // Feature 004 (D-07): un producto enlazado al menu no se puede eliminar.
  const variantes = db.prepare(`
    SELECT pm.nombre || CASE WHEN v.nombreCorto <> '' THEN ' · ' || v.nombreCorto ELSE '' END AS nombre
    FROM variantes_producto_menu v JOIN productos_menu pm ON pm.idProductoMenu = v.idProductoMenu
    WHERE v.idCompania = ? AND v.idProducto = ?
  `).all(companiaId(req), numeric(req.params.id, -1)).map((fila) => fila.nombre);
  const opciones = db.prepare('SELECT nombre FROM opciones_menu WHERE idCompania = ? AND idProducto = ?')
    .all(companiaId(req), numeric(req.params.id, -1)).map((fila) => fila.nombre);
  if (variantes.length || opciones.length) {
    const usos = [...variantes, ...opciones.map((nombre) => `opcion ${nombre}`)];
    throw httpError(409, `No se puede eliminar: el producto esta en el menu (${usos.join(', ')}). Quitalo del menu primero.`, {
      code: 'EN_MENU', variantes, opciones
    });
  }
  db.prepare('DELETE FROM productos WHERE idCompania = ? AND idProducto = ?').run(companiaId(req), req.params.id);
  res.status(204).end();
});

app.get('/api/clientes', (req, res) => {
  const q = `%${req.query.q || ''}%`;
  res.json(db.prepare(`
    SELECT * FROM clientes
    WHERE idCompania = ? AND (nombreCompleto LIKE ? OR numeroTelefono LIKE ? OR nit LIKE ? OR direccion LIKE ?)
    ORDER BY nombreCompleto
  `).all(companiaId(req), q, q, q, q));
});
app.post('/api/clientes', (req, res) => {
  requireFields(req.body, ['nombreCompleto', 'numeroTelefono']);
  const result = db.prepare('INSERT INTO clientes (idCompania, nombreCompleto, numeroTelefono, nit, direccion) VALUES (?, ?, ?, ?, ?)').run(companiaId(req), req.body.nombreCompleto, req.body.numeroTelefono, req.body.nit || '', req.body.direccion || '');
  res.status(201).json(db.prepare('SELECT * FROM clientes WHERE idCompania = ? AND idCliente = ?').get(companiaId(req), result.lastInsertRowid));
});

app.put('/api/clientes/:id', (req, res) => {
  requireFields(req.body, ['nombreCompleto', 'numeroTelefono']);
  db.prepare('UPDATE clientes SET nombreCompleto = ?, numeroTelefono = ?, nit = ?, direccion = ? WHERE idCompania = ? AND idCliente = ?').run(req.body.nombreCompleto, req.body.numeroTelefono, req.body.nit || '', req.body.direccion || '', companiaId(req), req.params.id);
  res.json(db.prepare('SELECT * FROM clientes WHERE idCompania = ? AND idCliente = ?').get(companiaId(req), req.params.id));
});

app.delete('/api/clientes/:id', (req, res) => {
  db.prepare('DELETE FROM clientes WHERE idCliente = ? AND idCliente <> 1').run(req.params.id);
  res.status(204).end();
});

app.get('/api/proveedores', (req, res) => {
  const q = `%${req.query.q || ''}%`;
  res.json(db.prepare(`
    SELECT * FROM proveedores
    WHERE idCompania = ? AND (nombre LIKE ? OR numeroTelefono LIKE ? OR correo LIKE ?)
    ORDER BY nombre
  `).all(companiaId(req), q, q, q));
});

app.post('/api/proveedores', (req, res) => {
  requireFields(req.body, ['nombre']);
  const result = db.prepare(`
    INSERT INTO proveedores (idCompania, nombre, numeroTelefono, correo, direccion)
    VALUES (?, ?, ?, ?, ?)
  `).run(companiaId(req), req.body.nombre, req.body.numeroTelefono || '', req.body.correo || '', req.body.direccion || '');
  res.status(201).json(db.prepare('SELECT * FROM proveedores WHERE idProveedor = ?').get(result.lastInsertRowid));
});

app.put('/api/proveedores/:id', (req, res) => {
  requireFields(req.body, ['nombre']);
  db.prepare(`
    UPDATE proveedores
    SET nombre = ?, numeroTelefono = ?, correo = ?, direccion = ?
    WHERE idCompania = ? AND idProveedor = ?
  `).run(req.body.nombre, req.body.numeroTelefono || '', req.body.correo || '', req.body.direccion || '', companiaId(req), req.params.id);
  res.json(db.prepare('SELECT * FROM proveedores WHERE idProveedor = ?').get(req.params.id));
});

app.delete('/api/proveedores/:id', (req, res) => {
  db.prepare('DELETE FROM proveedores WHERE idCompania = ? AND idProveedor = ?').run(companiaId(req), req.params.id);
  res.status(204).end();
});

app.get('/api/personas-financieras', (req, res) => {
  const q = `%${req.query.q || ''}%`;
  res.json(db.prepare(`
    SELECT pf.*,
      COALESCE(SUM(CASE
        WHEN pa.tipo IN ('PRESTAMO_AL_NEGOCIO', 'APORTE_AL_NEGOCIO') THEN pa.monto - COALESCE(s.totalSubsanado, 0)
        WHEN pa.tipo IN ('DEVOLUCION_PAGADA', 'RETIRO_DEL_NEGOCIO') THEN -(pa.monto - COALESCE(s.totalSubsanado, 0))
        ELSE 0
      END), 0) AS negocioDebe,
      COALESCE(SUM(CASE
        WHEN pa.tipo = 'PRESTAMO_DEL_NEGOCIO' THEN pa.monto - COALESCE(s.totalSubsanado, 0)
        WHEN pa.tipo = 'DEVOLUCION_RECIBIDA' THEN -(pa.monto - COALESCE(s.totalSubsanado, 0))
        ELSE 0
      END), 0) AS personaDebe
    FROM personas_financieras pf
    LEFT JOIN prestamos_aportes pa ON pa.idPersonaFinanciera = pf.idPersonaFinanciera
    LEFT JOIN (
      SELECT idMovimiento, SUM(monto) AS totalSubsanado
      FROM subsanaciones_prestamos_aportes
      GROUP BY idMovimiento
    ) s ON s.idMovimiento = pa.idMovimiento
    WHERE pf.idCompania = ? AND (pf.nombre LIKE ? OR pf.relacion LIKE ?)
    GROUP BY pf.idPersonaFinanciera
    ORDER BY pf.nombre
  `).all(companiaId(req), q, q));
});

app.post('/api/personas-financieras', (req, res) => {
  requireFields(req.body, ['nombre', 'relacion']);
  const result = db.prepare(`
    INSERT INTO personas_financieras (idCompania, nombre, relacion, numeroTelefono, notas)
    VALUES (?, ?, ?, ?, ?)
  `).run(companiaId(req), req.body.nombre, req.body.relacion, req.body.numeroTelefono || '', req.body.notas || '');
  res.status(201).json(db.prepare('SELECT * FROM personas_financieras WHERE idPersonaFinanciera = ?').get(result.lastInsertRowid));
});

app.put('/api/personas-financieras/:id', (req, res) => {
  requireFields(req.body, ['nombre', 'relacion']);
  db.prepare(`
    UPDATE personas_financieras
    SET nombre = ?, relacion = ?, numeroTelefono = ?, notas = ?
    WHERE idCompania = ? AND idPersonaFinanciera = ?
  `).run(req.body.nombre, req.body.relacion, req.body.numeroTelefono || '', req.body.notas || '', companiaId(req), req.params.id);
  res.json(db.prepare('SELECT * FROM personas_financieras WHERE idPersonaFinanciera = ?').get(req.params.id));
});

app.delete('/api/personas-financieras/:id', (req, res) => {
  const usado = db.prepare('SELECT COUNT(*) total FROM prestamos_aportes WHERE idPersonaFinanciera = ?').get(req.params.id).total;
  if (usado > 0) return res.status(400).json({ error: 'No se puede eliminar una persona con movimientos registrados' });
  db.prepare('DELETE FROM personas_financieras WHERE idCompania = ? AND idPersonaFinanciera = ?').run(companiaId(req), req.params.id);
  res.status(204).end();
});

app.get('/api/prestamos-aportes', (req, res) => {
  const where = [];
  const params = [];
  if (req.query.idPersonaFinanciera) {
    where.push('pa.idPersonaFinanciera = ?');
    params.push(req.query.idPersonaFinanciera);
  }
  where.push('pa.idCompania = ?');
  params.push(companiaId(req));
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const movimientos = db.prepare(`
    SELECT pa.*, pf.nombre AS persona, pf.relacion, u.nombre AS usuario,
      COALESCE(s.totalSubsanado, 0) AS subsanado,
      MAX(pa.monto - COALESCE(s.totalSubsanado, 0), 0) AS saldo,
      CASE
        WHEN COALESCE(s.totalSubsanado, 0) <= 0 THEN 'PENDIENTE'
        WHEN COALESCE(s.totalSubsanado, 0) < pa.monto THEN 'PARCIAL'
        ELSE 'SUBSANADO'
      END AS estado
    FROM prestamos_aportes pa
    INNER JOIN personas_financieras pf ON pf.idPersonaFinanciera = pa.idPersonaFinanciera
    INNER JOIN usuarios u ON u.idUsuario = pa.idUsuario
    LEFT JOIN (
      SELECT idMovimiento, SUM(monto) AS totalSubsanado
      FROM subsanaciones_prestamos_aportes
      GROUP BY idMovimiento
    ) s ON s.idMovimiento = pa.idMovimiento
    ${whereSql}
    ORDER BY pa.fecha DESC, pa.idMovimiento DESC
    LIMIT 200
  `).all(...params);
  res.json(movimientos);
});

app.get('/api/prestamos-aportes/:id', (req, res) => {
  const movimiento = db.prepare(`
    SELECT pa.*, pf.nombre AS persona, pf.relacion, u.nombre AS usuario,
      COALESCE(s.totalSubsanado, 0) AS subsanado,
      MAX(pa.monto - COALESCE(s.totalSubsanado, 0), 0) AS saldo,
      CASE
        WHEN COALESCE(s.totalSubsanado, 0) <= 0 THEN 'PENDIENTE'
        WHEN COALESCE(s.totalSubsanado, 0) < pa.monto THEN 'PARCIAL'
        ELSE 'SUBSANADO'
      END AS estado
    FROM prestamos_aportes pa
    INNER JOIN personas_financieras pf ON pf.idPersonaFinanciera = pa.idPersonaFinanciera
    INNER JOIN usuarios u ON u.idUsuario = pa.idUsuario
    LEFT JOIN (
      SELECT idMovimiento, SUM(monto) AS totalSubsanado
      FROM subsanaciones_prestamos_aportes
      GROUP BY idMovimiento
    ) s ON s.idMovimiento = pa.idMovimiento
    WHERE pa.idMovimiento = ?
  `).get(req.params.id);
  if (!movimiento) return res.status(404).json({ error: 'Movimiento no encontrado' });
  const subsanaciones = db.prepare(`
    SELECT s.*, mp.nombre AS medioPago, u.nombre AS usuario
    FROM subsanaciones_prestamos_aportes s
    LEFT JOIN medios_pago mp ON mp.idMedioPago = s.idMedioPago
    INNER JOIN usuarios u ON u.idUsuario = s.idUsuario
    WHERE s.idMovimiento = ?
    ORDER BY s.fecha DESC, s.idSubsanacion DESC
  `).all(req.params.id);
  res.json({ ...movimiento, subsanaciones });
});

app.post('/api/prestamos-aportes', (req, res) => {
  requireFields(req.body, ['idPersonaFinanciera', 'tipo', 'monto', 'idUsuario']);
  const tipos = [
    'APORTE_AL_NEGOCIO',
    'RETIRO_DEL_NEGOCIO',
    'PRESTAMO_AL_NEGOCIO',
    'PRESTAMO_DEL_NEGOCIO',
    'DEVOLUCION_RECIBIDA',
    'DEVOLUCION_PAGADA'
  ];
  if (!tipos.includes(req.body.tipo)) return res.status(400).json({ error: 'Tipo de movimiento invalido' });
  const monto = numeric(req.body.monto, 0);
  if (monto <= 0) return res.status(400).json({ error: 'El monto debe ser mayor que cero' });

  const convertirCompra = req.body.compraDesdeMovimiento?.activa === true;
  if (convertirCompra && !['APORTE_AL_NEGOCIO', 'PRESTAMO_AL_NEGOCIO', 'DEVOLUCION_RECIBIDA'].includes(req.body.tipo)) {
    return res.status(400).json({ error: 'Solo los movimientos de entrada pueden convertirse en compra' });
  }
  let productosCompraDesdeMovimiento = [];
  let montoCompraDesdeMovimiento = 0;
  if (convertirCompra) {
    if (!req.body.compraDesdeMovimiento.idProveedor) return res.status(400).json({ error: 'Debe seleccionar proveedor para crear la compra' });
    const proveedor = db.prepare('SELECT * FROM proveedores WHERE idCompania = ? AND idProveedor = ?').get(companiaId(req), req.body.compraDesdeMovimiento.idProveedor);
    if (!proveedor) return res.status(400).json({ error: 'Proveedor no disponible para la compra' });
    if (!Array.isArray(req.body.compraDesdeMovimiento.productos) || req.body.compraDesdeMovimiento.productos.length === 0) {
      return res.status(400).json({ error: 'Debe agregar al menos un articulo para crear la compra' });
    }

    productosCompraDesdeMovimiento = req.body.compraDesdeMovimiento.productos.map((item) => {
      const cantidad = numeric(item.cantidadComprada || item.cantidad, 0);
      const precioCompra = numeric(item.precioCompra, 0);
      const descripcion = String(item.descripcion || '').trim();
      if (!descripcion) {
        const error = new Error('Cada articulo de la compra debe tener descripcion');
        error.status = 400;
        throw error;
      }
      if (cantidad <= 0 || precioCompra < 0) {
        const error = new Error('La cantidad debe ser mayor que cero y el costo no puede ser negativo');
        error.status = 400;
        throw error;
      }
      montoCompraDesdeMovimiento += cantidad * precioCompra;
      return { descripcion, cantidadComprada: cantidad, precioCompra };
    });
    // design 003: los articulos de la compra generada tambien exigen centro de costo (antes de crear nada).
    const clasificacionMovimiento = clasificarItemsCompra(companiaId(req), req.body.compraDesdeMovimiento.productos);
    productosCompraDesdeMovimiento = productosCompraDesdeMovimiento.map((producto, indice) => ({ ...producto, ...clasificacionMovimiento[indice] }));

    if (Math.abs(montoCompraDesdeMovimiento - monto) > 0.01) {
      return res.status(400).json({ error: 'El total de articulos de la compra debe coincidir con el monto del movimiento' });
    }
  }

  const crearMovimiento = db.transaction(() => {
    const fecha = nowSql();
    const result = db.prepare(`
      INSERT INTO prestamos_aportes (idCompania, idPersonaFinanciera, tipo, monto, fecha, descripcion, idUsuario)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(companiaId(req), req.body.idPersonaFinanciera, req.body.tipo, monto, fecha, req.body.descripcion || '', req.body.idUsuario);

    let idCompra = null;
    if (convertirCompra) {
      const compra = db.prepare(`
        INSERT INTO compras (idCompania, monto, pago, fecha, fechaRegistro, idProveedor, idUsuario)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(companiaId(req), montoCompraDesdeMovimiento, montoCompraDesdeMovimiento, fecha, fecha, req.body.compraDesdeMovimiento.idProveedor, req.body.idUsuario);
      idCompra = compra.lastInsertRowid;
      const insertarProductoCompra = db.prepare(`
        INSERT INTO productos_comprados (
          idProducto, idCompra, codigoBarras, descripcion, precioCompra, precioVenta, cantidadComprada, idCentroCosto, idTipoGasto
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const producto of productosCompraDesdeMovimiento) {
        insertarProductoCompra.run(
          null, idCompra, null, producto.descripcion, producto.precioCompra, 0, producto.cantidadComprada,
          producto.idCentroCosto, producto.idTipoGasto
        );
      }
    }

    return { idMovimiento: result.lastInsertRowid, idCompra };
  });

  const creado = crearMovimiento();
  const movimiento = db.prepare(`
    SELECT pa.*, pf.nombre AS persona, pf.relacion, u.nombre AS usuario
    FROM prestamos_aportes pa
    INNER JOIN personas_financieras pf ON pf.idPersonaFinanciera = pa.idPersonaFinanciera
    INNER JOIN usuarios u ON u.idUsuario = pa.idUsuario
    WHERE pa.idMovimiento = ?
  `).get(creado.idMovimiento);
  res.status(201).json({ ...movimiento, idCompra: creado.idCompra });
});
app.put('/api/prestamos-aportes/:id', (req, res) => {
  requireFields(req.body, ['idPersonaFinanciera', 'tipo', 'monto', 'idUsuario']);
  const tipos = [
    'APORTE_AL_NEGOCIO',
    'RETIRO_DEL_NEGOCIO',
    'PRESTAMO_AL_NEGOCIO',
    'PRESTAMO_DEL_NEGOCIO',
    'DEVOLUCION_RECIBIDA',
    'DEVOLUCION_PAGADA'
  ];
  if (!tipos.includes(req.body.tipo)) return res.status(400).json({ error: 'Tipo de movimiento invalido' });
  const monto = numeric(req.body.monto, 0);
  if (monto <= 0) return res.status(400).json({ error: 'El monto debe ser mayor que cero' });

  const actual = db.prepare('SELECT * FROM prestamos_aportes WHERE idMovimiento = ?').get(req.params.id);
  if (!actual) return res.status(404).json({ error: 'Movimiento no encontrado' });

  db.prepare(`
    UPDATE prestamos_aportes
    SET idPersonaFinanciera = ?, tipo = ?, monto = ?, descripcion = ?, idUsuario = ?
    WHERE idMovimiento = ?
  `).run(req.body.idPersonaFinanciera, req.body.tipo, monto, req.body.descripcion || '', req.body.idUsuario, req.params.id);

  res.json(db.prepare(`
    SELECT pa.*, pf.nombre AS persona, pf.relacion, u.nombre AS usuario
    FROM prestamos_aportes pa
    INNER JOIN personas_financieras pf ON pf.idPersonaFinanciera = pa.idPersonaFinanciera
    INNER JOIN usuarios u ON u.idUsuario = pa.idUsuario
    WHERE pa.idMovimiento = ?
  `).get(req.params.id));
});

app.post('/api/prestamos-aportes/:id/subsanaciones', (req, res) => {
  requireFields(req.body, ['monto', 'idUsuario']);
  const movimiento = db.prepare(`
    SELECT pa.*, COALESCE(SUM(s.monto), 0) AS subsanado
    FROM prestamos_aportes pa
    LEFT JOIN subsanaciones_prestamos_aportes s ON s.idMovimiento = pa.idMovimiento
    WHERE pa.idMovimiento = ?
    GROUP BY pa.idMovimiento
  `).get(req.params.id);
  if (!movimiento) return res.status(404).json({ error: 'Movimiento no encontrado' });

  const monto = numeric(req.body.monto, 0);
  const saldo = Math.max(numeric(movimiento.monto) - numeric(movimiento.subsanado), 0);
  if (monto <= 0) return res.status(400).json({ error: 'El monto debe ser mayor que cero' });
  if (monto > saldo) return res.status(400).json({ error: 'La subsanacion no puede superar el saldo pendiente' });

  if (req.body.idMedioPago) {
    const medio = db.prepare('SELECT * FROM medios_pago WHERE idMedioPago = ? AND activo = 1').get(req.body.idMedioPago);
    if (!medio) return res.status(400).json({ error: 'Medio de pago no disponible' });
  }

  const result = db.prepare(`
    INSERT INTO subsanaciones_prestamos_aportes (
      idMovimiento, monto, fecha, idMedioPago, referencia, descripcion, idUsuario
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    req.params.id,
    monto,
    nowSql(),
    req.body.idMedioPago || null,
    req.body.referencia || '',
    req.body.descripcion || '',
    req.body.idUsuario
  );

  res.status(201).json(db.prepare(`
    SELECT s.*, mp.nombre AS medioPago, u.nombre AS usuario
    FROM subsanaciones_prestamos_aportes s
    LEFT JOIN medios_pago mp ON mp.idMedioPago = s.idMedioPago
    INNER JOIN usuarios u ON u.idUsuario = s.idUsuario
    WHERE s.idSubsanacion = ?
  `).get(result.lastInsertRowid));
});


app.post('/api/prestamos-aportes/:id/eliminar', (req, res) => {
  const idCompania = companiaId(req);
  const confirmacion = String(req.body.confirmacion || '').trim().toUpperCase();
  const contrasena = String(req.body.contrasena || '');
  if (confirmacion !== 'ELIMINAR') return res.status(400).json({ error: 'Debes confirmar escribiendo ELIMINAR' });

  const storedPassword = getCompanySetting(idCompania, DELETE_PASSWORD_SETTING, '');
  if (!storedPassword) return res.status(400).json({ error: 'Configura primero la contraseña de eliminación en Empresa' });
  if (!verifyPassword(contrasena, storedPassword)) return res.status(403).json({ error: 'Contraseña de eliminación incorrecta' });

  const movimiento = db.prepare('SELECT idMovimiento FROM prestamos_aportes WHERE idMovimiento = ? AND idCompania = ?').get(req.params.id, idCompania);
  if (!movimiento) return res.status(404).json({ error: 'Movimiento no encontrado' });

  const tx = db.transaction(() => {
    db.prepare('DELETE FROM subsanaciones_prestamos_aportes WHERE idMovimiento = ?').run(req.params.id);
    db.prepare('DELETE FROM prestamos_aportes WHERE idMovimiento = ? AND idCompania = ?').run(req.params.id, idCompania);
  });
  tx();

  res.json({ ok: true });
});
app.get('/api/usuarios', (req, res) => {
  res.json(db.prepare('SELECT idUsuario, nombre FROM usuarios ORDER BY nombre').all());
});

app.post('/api/usuarios', (req, res) => {
  requireFields(req.body, ['nombre', 'contrasena']);
  const result = db.prepare('INSERT INTO usuarios (nombre, contrasena) VALUES (?, ?)').run(req.body.nombre, hashPassword(req.body.contrasena));
  res.status(201).json(db.prepare('SELECT idUsuario, nombre FROM usuarios WHERE idUsuario = ?').get(result.lastInsertRowid));
});

app.put('/api/usuarios/:id/contrasena', (req, res) => {
  requireFields(req.body, ['contrasenaActual', 'contrasenaNueva']);
  const actual = db.prepare('SELECT contrasena FROM usuarios WHERE idUsuario = ?').get(req.usuario.idUsuario);
  if (!verifyPassword(req.body.contrasenaActual, actual?.contrasena)) {
    return res.status(403).json({ error: 'Tu contrasena actual es incorrecta' });
  }
  const nueva = String(req.body.contrasenaNueva);
  if (nueva.length < 8) return res.status(400).json({ error: 'La nueva contrasena debe tener al menos 8 caracteres' });
  const result = db.prepare('UPDATE usuarios SET contrasena = ? WHERE idUsuario = ?').run(hashPassword(nueva), req.params.id);
  if (!result.changes) return res.status(404).json({ error: 'Usuario no encontrado' });
  res.json({ ok: true });
});

app.get('/api/permisos', (req, res) => {
  res.json(db.prepare('SELECT * FROM permisos ORDER BY clave').all());
});

app.get('/api/permisos/de/:idUsuario', (req, res) => {
  res.json(db.prepare(`
    SELECT p.*
    FROM permisos p
    INNER JOIN permisos_usuarios pu ON pu.idPermiso = p.idPermiso
    WHERE pu.idUsuario = ?
    ORDER BY p.clave
  `).all(req.params.idUsuario));
});

app.put('/api/permisos/de/:idUsuario', (req, res) => {
  const ids = Array.isArray(req.body.idPermisos) ? req.body.idPermisos : [];
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM permisos_usuarios WHERE idUsuario = ?').run(req.params.idUsuario);
    const insert = db.prepare('INSERT OR IGNORE INTO permisos_usuarios (idUsuario, idPermiso) VALUES (?, ?)');
    for (const idPermiso of ids) insert.run(req.params.idUsuario, idPermiso);
  });
  tx();
  res.json({ ok: true });
});

app.get('/api/medios-pago', (req, res) => {
  const incluirInactivos = req.query.incluirInactivos === '1';
  const medios = db.prepare(`
    SELECT * FROM medios_pago
    WHERE idCompania = ?
    ${incluirInactivos ? '' : 'AND activo = 1'}
    ORDER BY nombre
  `).all(companiaId(req));
  res.json(medios);
});

app.post('/api/medios-pago', (req, res) => {
  requireFields(req.body, ['nombre']);
  const result = db.prepare('INSERT INTO medios_pago (idCompania, nombre, activo) VALUES (?, ?, ?)').run(companiaId(req), req.body.nombre, req.body.activo === false ? 0 : 1);
  res.status(201).json(db.prepare('SELECT * FROM medios_pago WHERE idMedioPago = ?').get(result.lastInsertRowid));
});

app.put('/api/medios-pago/:id', (req, res) => {
  requireFields(req.body, ['nombre']);
  db.prepare('UPDATE medios_pago SET nombre = ?, activo = ? WHERE idCompania = ? AND idMedioPago = ?').run(req.body.nombre, req.body.activo === false || req.body.activo === 0 ? 0 : 1, companiaId(req), req.params.id);
  res.json(db.prepare('SELECT * FROM medios_pago WHERE idMedioPago = ?').get(req.params.id));
});

app.delete('/api/medios-pago/:id', (req, res) => {
  const usado = db.prepare('SELECT COUNT(*) total FROM pagos_ventas WHERE idMedioPago = ?').get(req.params.id).total;
  if (usado > 0) {
    db.prepare('UPDATE medios_pago SET activo = 0 WHERE idCompania = ? AND idMedioPago = ?').run(companiaId(req), req.params.id);
    return res.json(db.prepare('SELECT * FROM medios_pago WHERE idMedioPago = ?').get(req.params.id));
  }
  db.prepare('DELETE FROM medios_pago WHERE idCompania = ? AND idMedioPago = ?').run(companiaId(req), req.params.id);
  res.status(204).end();
});

app.get('/api/ajustes/empresa', (req, res) => {
  let empresa = db.prepare('SELECT * FROM empresa WHERE idCompania = ? ORDER BY idEmpresa LIMIT 1').get(companiaId(req));
  if (!empresa) {
    const result = db.prepare('INSERT INTO empresa (idCompania, nombre, direccion, telefono, mensajePersonal) VALUES (?, ?, ?, ?, ?)').run(companiaId(req), '', '', '', '');
    empresa = db.prepare('SELECT * FROM empresa WHERE idEmpresa = ?').get(result.lastInsertRowid);
  }
  res.json(empresa);
});

app.put('/api/ajustes/empresa', (req, res) => {
  db.prepare(`
    UPDATE empresa
    SET nombre = ?, direccion = ?, telefono = ?, mensajePersonal = ?
    WHERE idCompania = ?
  `).run(req.body.nombre || '', req.body.direccion || '', req.body.telefono || '', req.body.mensajePersonal || '', companiaId(req));
  res.json(db.prepare('SELECT * FROM empresa WHERE idCompania = ? ORDER BY idEmpresa LIMIT 1').get(companiaId(req)));
});

app.get('/api/ajustes/impresion', (req, res) => {
  res.json(getPrintSettings(companiaId(req)));
});

app.put('/api/ajustes/impresion', (req, res) => {
  const width = Math.min(Math.max(numeric(req.body.width, 35), 28), 48);
  const settings = {
    width,
    imprimirTicketCliente: req.body.imprimirTicketCliente === false || req.body.imprimirTicketCliente === 0 ? false : true,
    imprimirComandaCocina: req.body.imprimirComandaCocina === true || req.body.imprimirComandaCocina === 1
  };

  setCompanySetting(companiaId(req), 'IMPRESION_WIDTH', String(settings.width));
  setCompanySetting(companiaId(req), 'IMPRESION_TICKET_CLIENTE', settings.imprimirTicketCliente ? '1' : '0');
  setCompanySetting(companiaId(req), 'IMPRESION_COMANDA_COCINA', settings.imprimirComandaCocina ? '1' : '0');

  res.json(settings);
});


app.get('/api/ajustes/seguridad', (req, res) => {
  const storedPassword = getCompanySetting(companiaId(req), DELETE_PASSWORD_SETTING, '');
  res.json({ contrasenaEliminacionConfigurada: Boolean(storedPassword) });
});

app.put('/api/ajustes/seguridad', (req, res) => {
  const idCompania = companiaId(req);
  const password = String(req.body.contrasenaEliminacion || '').trim();
  if (password) setCompanySetting(idCompania, DELETE_PASSWORD_SETTING, hashPassword(password));
  if (req.body.limpiarContrasena === true) setCompanySetting(idCompania, DELETE_PASSWORD_SETTING, '');

  const storedPassword = getCompanySetting(idCompania, DELETE_PASSWORD_SETTING, '');
  res.json({ contrasenaEliminacionConfigurada: Boolean(storedPassword), contrasenaEliminacion: '' });
});
app.get('/api/caja/resumen', (req, res) => {
  const idCompania = companiaId(req);
  const ventasGeneradas = db.prepare('SELECT COALESCE(SUM(monto), 0) total FROM ventas_contado WHERE idCompania = ?').get(idCompania).total;
  const ventasCobradas = db.prepare(`
    SELECT COALESCE(SUM(CASE
      WHEN p.cantidadPagos IS NULL THEN v.pago
      ELSE p.totalPagos
    END), 0) total
    FROM ventas_contado v
    LEFT JOIN (
      SELECT idVenta, COUNT(*) AS cantidadPagos, SUM(monto) AS totalPagos
      FROM pagos_ventas
      GROUP BY idVenta
    ) p ON p.idVenta = v.idVenta
    WHERE v.idCompania = ?
  `).get(idCompania).total;
  const abonos = db.prepare('SELECT COALESCE(SUM(monto), 0) total FROM abonos').get().total;
  const ingresos = db.prepare('SELECT COALESCE(SUM(monto), 0) total FROM ingresos WHERE idCompania = ?').get(idCompania).total;
  const egresos = db.prepare('SELECT COALESCE(SUM(monto), 0) total FROM egresos WHERE idCompania = ?').get(idCompania).total;
  const comprasGeneradas = db.prepare('SELECT COALESCE(SUM(monto), 0) total FROM compras WHERE idCompania = ?').get(idCompania).total;
  const comprasPagadas = db.prepare('SELECT COALESCE(SUM(pago), 0) total FROM compras WHERE idCompania = ?').get(idCompania).total;
  const entradaPrestamosAportes = db.prepare(`
    SELECT COALESCE(SUM(monto), 0) total FROM (
      SELECT monto FROM prestamos_aportes WHERE idCompania = @idCompania AND tipo IN ('APORTE_AL_NEGOCIO', 'PRESTAMO_AL_NEGOCIO', 'DEVOLUCION_RECIBIDA')
      UNION ALL
      SELECT s.monto
      FROM subsanaciones_prestamos_aportes s
      INNER JOIN prestamos_aportes pa ON pa.idMovimiento = s.idMovimiento
      WHERE pa.idCompania = @idCompania AND pa.tipo IN ('RETIRO_DEL_NEGOCIO', 'PRESTAMO_DEL_NEGOCIO', 'DEVOLUCION_PAGADA')
    )
  `).get({ idCompania }).total;
  const salidaPrestamosAportes = db.prepare(`
    SELECT COALESCE(SUM(monto), 0) total FROM (
      SELECT monto FROM prestamos_aportes WHERE idCompania = @idCompania AND tipo IN ('RETIRO_DEL_NEGOCIO', 'PRESTAMO_DEL_NEGOCIO', 'DEVOLUCION_PAGADA')
      UNION ALL
      SELECT s.monto
      FROM subsanaciones_prestamos_aportes s
      INNER JOIN prestamos_aportes pa ON pa.idMovimiento = s.idMovimiento
      WHERE pa.idCompania = @idCompania AND pa.tipo IN ('APORTE_AL_NEGOCIO', 'PRESTAMO_AL_NEGOCIO', 'DEVOLUCION_RECIBIDA')
    )
  `).get({ idCompania }).total;
  const prestamosAportesNeto = entradaPrestamosAportes - salidaPrestamosAportes;
  const aportesEntrada = db.prepare(`
    SELECT COALESCE(SUM(monto), 0) total FROM (
      SELECT monto FROM prestamos_aportes WHERE idCompania = @idCompania AND tipo = 'APORTE_AL_NEGOCIO'
      UNION ALL
      SELECT s.monto
      FROM subsanaciones_prestamos_aportes s
      INNER JOIN prestamos_aportes pa ON pa.idMovimiento = s.idMovimiento
      WHERE pa.idCompania = @idCompania AND pa.tipo = 'RETIRO_DEL_NEGOCIO'
    )
  `).get({ idCompania }).total;
  const aportesSalida = db.prepare(`
    SELECT COALESCE(SUM(monto), 0) total FROM (
      SELECT monto FROM prestamos_aportes WHERE idCompania = @idCompania AND tipo = 'RETIRO_DEL_NEGOCIO'
      UNION ALL
      SELECT s.monto
      FROM subsanaciones_prestamos_aportes s
      INNER JOIN prestamos_aportes pa ON pa.idMovimiento = s.idMovimiento
      WHERE pa.idCompania = @idCompania AND pa.tipo = 'APORTE_AL_NEGOCIO'
    )
  `).get({ idCompania }).total;
  const prestamosEntrada = db.prepare(`
    SELECT COALESCE(SUM(monto), 0) total FROM (
      SELECT monto FROM prestamos_aportes WHERE idCompania = @idCompania AND tipo IN ('PRESTAMO_AL_NEGOCIO', 'DEVOLUCION_RECIBIDA')
      UNION ALL
      SELECT s.monto
      FROM subsanaciones_prestamos_aportes s
      INNER JOIN prestamos_aportes pa ON pa.idMovimiento = s.idMovimiento
      WHERE pa.idCompania = @idCompania AND pa.tipo IN ('PRESTAMO_DEL_NEGOCIO', 'DEVOLUCION_PAGADA')
    )
  `).get({ idCompania }).total;
  const prestamosSalida = db.prepare(`
    SELECT COALESCE(SUM(monto), 0) total FROM (
      SELECT monto FROM prestamos_aportes WHERE idCompania = @idCompania AND tipo IN ('PRESTAMO_DEL_NEGOCIO', 'DEVOLUCION_PAGADA')
      UNION ALL
      SELECT s.monto
      FROM subsanaciones_prestamos_aportes s
      INNER JOIN prestamos_aportes pa ON pa.idMovimiento = s.idMovimiento
      WHERE pa.idCompania = @idCompania AND pa.tipo IN ('PRESTAMO_AL_NEGOCIO', 'DEVOLUCION_RECIBIDA')
    )
  `).get({ idCompania }).total;
  const aportesNeto = aportesEntrada - aportesSalida;
  const prestamosNeto = prestamosEntrada - prestamosSalida;
  const totalCaja = ventasCobradas + abonos + ingresos + entradaPrestamosAportes - egresos - comprasPagadas - salidaPrestamosAportes;
  const balanceSistema = ventasGeneradas + abonos + ingresos + entradaPrestamosAportes - egresos - comprasGeneradas - salidaPrestamosAportes;
  const pendientePorMover = balanceSistema - totalCaja;

  res.json({
    ventas: ventasCobradas,
    ventasCobradas,
    ventasGeneradas,
    abonos,
    ingresos,
    egresos,
    compras: comprasPagadas,
    comprasPagadas,
    comprasGeneradas,
    entradaPrestamosAportes,
    salidaPrestamosAportes,
      prestamosAportesNeto,
      aportesEntrada,
      aportesSalida,
      aportesNeto,
      prestamosEntrada,
      prestamosSalida,
      prestamosNeto,
    total: totalCaja,
    totalCaja,
    balanceSistema,
    pendientePorMover
  });
});

app.get('/api/caja/movimientos', (req, res) => {
  const idCompania = companiaId(req);
  const limite = queryLimit(req, 100, 5000);

  const todosMovimientos = db.prepare(`
    SELECT *
    FROM (
      SELECT v.idCompania,
             'PAGO_VENTA-' || pv.idPagoVenta AS idMovimientoCaja,
             'VENTA' AS origen,
             CASE WHEN pv.monto < 0 THEN 'Devolucion de venta' ELSE 'Pago de venta' END AS tipo,
             CASE WHEN pv.monto < 0 THEN 'SALIDA' ELSE 'ENTRADA' END AS direccion,
             ABS(pv.monto) AS monto,
             COALESCE(v.fechaRegistro, v.fecha) AS fecha,
             COALESCE(v.fechaRegistro, v.fecha) AS fechaRegistro,
             mp.nombre AS medioPago,
             'Venta #' || v.idVenta || ' - ' || c.nombreCompleto AS descripcion,
             pv.referencia,
             u.nombre AS usuario,
             c.nombreCompleto AS tercero,
             v.idVenta AS idReferencia,
             pv.idPagoVenta AS orden
      FROM pagos_ventas pv
      INNER JOIN ventas_contado v ON v.idVenta = pv.idVenta
      INNER JOIN clientes c ON c.idCliente = v.idCliente
      INNER JOIN usuarios u ON u.idUsuario = v.idUsuario
      LEFT JOIN medios_pago mp ON mp.idMedioPago = pv.idMedioPago

      UNION ALL

      SELECT v.idCompania,
             'PAGO_VENTA-HIST-' || v.idVenta AS idMovimientoCaja,
             'VENTA' AS origen,
             'Pago historico de venta' AS tipo,
             'ENTRADA' AS direccion,
             v.pago AS monto,
             COALESCE(v.fechaRegistro, v.fecha) AS fecha,
             COALESCE(v.fechaRegistro, v.fecha) AS fechaRegistro,
             NULL AS medioPago,
             'Venta #' || v.idVenta || ' - ' || c.nombreCompleto AS descripcion,
             'Sin detalle de medio de pago' AS referencia,
             u.nombre AS usuario,
             c.nombreCompleto AS tercero,
             v.idVenta AS idReferencia,
             v.idVenta AS orden
      FROM ventas_contado v
      INNER JOIN clientes c ON c.idCliente = v.idCliente
      INNER JOIN usuarios u ON u.idUsuario = v.idUsuario
      LEFT JOIN pagos_ventas pv ON pv.idVenta = v.idVenta
      WHERE pv.idVenta IS NULL AND v.pago > 0

      UNION ALL

      SELECT c.idCompania,
             'COMPRA-' || c.idCompra AS idMovimientoCaja,
             'COMPRA' AS origen,
             'Pago de compra' AS tipo,
             'SALIDA' AS direccion,
             c.pago AS monto,
             COALESCE(c.fechaRegistro, c.fecha) AS fecha,
             COALESCE(c.fechaRegistro, c.fecha) AS fechaRegistro,
             NULL AS medioPago,
             'Compra #' || c.idCompra || ' - ' || p.nombre AS descripcion,
             NULL AS referencia,
             u.nombre AS usuario,
             p.nombre AS tercero,
             c.idCompra AS idReferencia,
             c.idCompra AS orden
      FROM compras c
      INNER JOIN proveedores p ON p.idProveedor = c.idProveedor
      INNER JOIN usuarios u ON u.idUsuario = c.idUsuario
      WHERE c.pago > 0

      UNION ALL

      SELECT i.idCompania,
             'INGRESO-' || i.idIngreso AS idMovimientoCaja,
             'INGRESO' AS origen,
             'Ingreso manual' AS tipo,
             'ENTRADA' AS direccion,
             i.monto,
             i.fecha,
             i.fecha AS fechaRegistro,
             NULL AS medioPago,
             i.descripcion,
             NULL AS referencia,
             u.nombre AS usuario,
             NULL AS tercero,
             i.idIngreso AS idReferencia,
             i.idIngreso AS orden
      FROM ingresos i
      INNER JOIN usuarios u ON u.idUsuario = i.idUsuario

      UNION ALL

      SELECT e.idCompania,
             'EGRESO-' || e.idEgreso AS idMovimientoCaja,
             'EGRESO' AS origen,
             'Egreso manual' AS tipo,
             'SALIDA' AS direccion,
             e.monto,
             e.fecha,
             e.fecha AS fechaRegistro,
             NULL AS medioPago,
             e.descripcion,
             NULL AS referencia,
             u.nombre AS usuario,
             NULL AS tercero,
             e.idEgreso AS idReferencia,
             e.idEgreso AS orden
      FROM egresos e
      INNER JOIN usuarios u ON u.idUsuario = e.idUsuario

      UNION ALL

      SELECT pa.idCompania,
             'PRESTAMO_APORTE-' || pa.idMovimiento AS idMovimientoCaja,
             'PRESTAMOS_APORTES' AS origen,
             pa.tipo,
             CASE
               WHEN pa.tipo IN ('APORTE_AL_NEGOCIO', 'PRESTAMO_AL_NEGOCIO', 'DEVOLUCION_RECIBIDA') THEN 'ENTRADA'
               ELSE 'SALIDA'
             END AS direccion,
             pa.monto,
             pa.fecha,
             pa.fecha AS fechaRegistro,
             NULL AS medioPago,
             pa.descripcion,
             NULL AS referencia,
             u.nombre AS usuario,
             pf.nombre AS tercero,
             pa.idMovimiento AS idReferencia,
             pa.idMovimiento AS orden
      FROM prestamos_aportes pa
      INNER JOIN personas_financieras pf ON pf.idPersonaFinanciera = pa.idPersonaFinanciera
      INNER JOIN usuarios u ON u.idUsuario = pa.idUsuario

      UNION ALL

      SELECT pa.idCompania,
             'SUBSANACION-' || s.idSubsanacion AS idMovimientoCaja,
             'SUBSANACION' AS origen,
             'Subsanacion de ' || pa.tipo AS tipo,
             CASE
               WHEN pa.tipo IN ('RETIRO_DEL_NEGOCIO', 'PRESTAMO_DEL_NEGOCIO', 'DEVOLUCION_PAGADA') THEN 'ENTRADA'
               ELSE 'SALIDA'
             END AS direccion,
             s.monto,
             s.fecha,
             s.fecha AS fechaRegistro,
             mp.nombre AS medioPago,
             s.descripcion,
             s.referencia,
             u.nombre AS usuario,
             pf.nombre AS tercero,
             s.idSubsanacion AS idReferencia,
             s.idSubsanacion AS orden
      FROM subsanaciones_prestamos_aportes s
      INNER JOIN prestamos_aportes pa ON pa.idMovimiento = s.idMovimiento
      INNER JOIN personas_financieras pf ON pf.idPersonaFinanciera = pa.idPersonaFinanciera
      INNER JOIN usuarios u ON u.idUsuario = s.idUsuario
      LEFT JOIN medios_pago mp ON mp.idMedioPago = s.idMedioPago

      UNION ALL

      SELECT @idCompania AS idCompania,
             'ABONO-' || a.idAbono AS idMovimientoCaja,
             'ABONO' AS origen,
             'Abono' AS tipo,
             'ENTRADA' AS direccion,
             a.monto,
             a.fecha,
             a.fecha AS fechaRegistro,
             NULL AS medioPago,
             'Abono apartado #' || a.idApartado || ' - ' || c.nombreCompleto AS descripcion,
             NULL AS referencia,
             u.nombre AS usuario,
             c.nombreCompleto AS tercero,
             a.idAbono AS idReferencia,
             a.idAbono AS orden
      FROM abonos a
      INNER JOIN apartados ap ON ap.idApartado = a.idApartado
      INNER JOIN clientes c ON c.idCliente = ap.idCliente
      INNER JOIN usuarios u ON u.idUsuario = a.idUsuario
    ) movimientos
    WHERE idCompania = @idCompania
    ORDER BY fechaRegistro ASC, orden ASC
  `).all({ idCompania });

  let saldoCaja = 0;
  const movimientosConSaldo = todosMovimientos.map((movimiento) => {
    const monto = Number(movimiento.monto || 0);
    saldoCaja += movimiento.direccion === 'ENTRADA' ? monto : -monto;
    return { ...movimiento, saldoCaja };
  });

  const desde = req.query.desde ? String(req.query.desde).slice(0, 10) : '';
  const hasta = req.query.hasta ? String(req.query.hasta).slice(0, 10) : '';
  const origen = req.query.origen && req.query.origen !== 'TODOS' ? String(req.query.origen) : '';

  const filtrados = movimientosConSaldo.filter((movimiento) => {
    const fecha = String(movimiento.fecha || '').slice(0, 10);
    if (desde && fecha < desde) return false;
    if (hasta && fecha > hasta) return false;
    if (origen && movimiento.origen !== origen) return false;
    return true;
  });

  const ordenados = filtrados.sort((a, b) => {
    const fechaDiff = String(b.fechaRegistro || '').localeCompare(String(a.fechaRegistro || ''));
    if (fechaDiff !== 0) return fechaDiff;
    return Number(b.orden || 0) - Number(a.orden || 0);
  });
  const movimientos = limite ? ordenados.slice(0, limite) : ordenados;

  const resumen = movimientos.reduce((acc, movimiento) => {
    const monto = Number(movimiento.monto || 0);
    if (movimiento.direccion === 'ENTRADA') acc.entradas += monto;
    if (movimiento.direccion === 'SALIDA') acc.salidas += monto;
    acc.neto = acc.entradas - acc.salidas;
    acc.cantidad += 1;
    return acc;
  }, { entradas: 0, salidas: 0, neto: 0, cantidad: 0 });

  res.json({ movimientos, resumen });
});
// design 003 D-02: cada item de compra exige centro de costo; el tipo de gasto es opcional.
// clasificacionPrevia: ids ya usados en la compra (permite conservar un centro/tipo que se haya desactivado).
function clasificarItemsCompra(idCompania, items, clasificacionPrevia = { centros: new Set(), tipos: new Set() }) {
  const itemsSinCentro = items
    .map((item, indice) => (item.idCentroCosto === null || item.idCentroCosto === undefined || item.idCentroCosto === '' ? indice : null))
    .filter((indice) => indice !== null);
  if (itemsSinCentro.length) {
    throw httpError(400, 'Cada item de la compra debe tener centro de costo', { code: 'ITEMS_SIN_CENTRO', itemsSinCentro });
  }
  return items.map((item) => {
    const idCentro = numeric(item.idCentroCosto, -1);
    const idTipo = item.idTipoGasto ? numeric(item.idTipoGasto, -1) : null;
    return {
      idCentroCosto: validarReferenciaCatalogo(CATALOGO_CENTROS, idCompania, idCentro, clasificacionPrevia.centros.has(idCentro) ? idCentro : null),
      idTipoGasto: validarReferenciaCatalogo(CATALOGO_TIPOS, idCompania, idTipo, clasificacionPrevia.tipos.has(idTipo) ? idTipo : null)
    };
  });
}

function clasificacionPreviaCompra(idCompra) {
  const filas = db.prepare('SELECT idCentroCosto, idTipoGasto FROM productos_comprados WHERE idCompra = ?').all(idCompra);
  return {
    centros: new Set(filas.map((fila) => fila.idCentroCosto).filter(Boolean)),
    tipos: new Set(filas.map((fila) => fila.idTipoGasto).filter(Boolean))
  };
}

const SELECT_ITEMS_COMPRA = `
  SELECT pc.*, cc.nombre AS centroCosto, tg.nombre AS tipoGasto
  FROM productos_comprados pc
  LEFT JOIN centros_costo cc ON cc.idCentroCosto = pc.idCentroCosto
  LEFT JOIN tipos_gasto tg ON tg.idTipoGasto = pc.idTipoGasto
  WHERE pc.idCompra = ?
`;

app.get('/api/compras', (req, res) => {
  const limite = queryLimit(req, 100, 5000);
  const limitSql = limite ? 'LIMIT ?' : '';
  const params = limite ? [companiaId(req), limite] : [companiaId(req)];
  const compras = db.prepare(`
    SELECT c.idCompra, c.monto, c.pago, MAX(c.monto - c.pago, 0) AS saldo, c.fecha, c.idProveedor, c.idUsuario,
           p.nombre AS proveedor, u.nombre AS usuario,
           COUNT(pc.idCompra) AS cantidadProductos
    FROM compras c
    INNER JOIN proveedores p ON p.idProveedor = c.idProveedor
    INNER JOIN usuarios u ON u.idUsuario = c.idUsuario
    LEFT JOIN productos_comprados pc ON pc.idCompra = c.idCompra
    WHERE c.idCompania = ?
    GROUP BY c.idCompra
    ORDER BY c.idCompra DESC
    ${limitSql}
  `).all(...params);
  res.json(compras);
});

// design 003 D-03: ultima clasificacion usada por descripcion normalizada.
app.get('/api/compras/sugerencias-clasificacion', (req, res) => {
  const filas = db.prepare(`
    SELECT pc.descripcion, pc.idCentroCosto, pc.idTipoGasto
    FROM productos_comprados pc
    INNER JOIN compras c ON c.idCompra = pc.idCompra
    WHERE c.idCompania = ? AND pc.idCentroCosto IS NOT NULL
    ORDER BY pc.idProductoComprado ASC
  `).all(companiaId(req));
  const sugerencias = {};
  for (const fila of filas) {
    sugerencias[normalizarDescripcion(fila.descripcion)] = { idCentroCosto: fila.idCentroCosto, idTipoGasto: fila.idTipoGasto };
  }
  res.json(sugerencias);
});

function itemsPendientesClasificacion(idCompania, pendiente) {
  const columna = pendiente === 'tipo' ? 'idTipoGasto' : 'idCentroCosto';
  return db.prepare(`
    SELECT pc.idProductoComprado, pc.idCompra, pc.descripcion, pc.cantidadComprada, pc.precioCompra,
           pc.precioCompra * pc.cantidadComprada AS subtotal, pc.idCentroCosto, pc.idTipoGasto,
           c.fecha, p.nombre AS proveedor
    FROM productos_comprados pc
    INNER JOIN compras c ON c.idCompra = pc.idCompra
    LEFT JOIN proveedores p ON p.idProveedor = c.idProveedor
    WHERE c.idCompania = ? AND pc.${columna} IS NULL
    ORDER BY c.fecha DESC, pc.idProductoComprado DESC
  `).all(idCompania);
}

// design 003 D-04: items sin centro (o sin tipo) agrupados por descripcion normalizada.
app.get('/api/compras/items-por-clasificar', (req, res) => {
  const pendiente = req.query.pendiente === 'tipo' ? 'tipo' : 'centro';
  const filtro = normalizarDescripcion(req.query.q);
  const grupos = new Map();
  for (const item of itemsPendientesClasificacion(companiaId(req), pendiente)) {
    const clave = normalizarDescripcion(item.descripcion);
    if (filtro && !clave.includes(filtro)) continue;
    if (!grupos.has(clave)) grupos.set(clave, { descripcion: clave, ejemplo: item.descripcion, cantidadItems: 0, total: 0, desde: item.fecha, hasta: item.fecha, items: [] });
    const grupo = grupos.get(clave);
    grupo.cantidadItems += 1;
    grupo.total += item.subtotal;
    if (item.fecha < grupo.desde) grupo.desde = item.fecha;
    if (item.fecha > grupo.hasta) grupo.hasta = item.fecha;
    grupo.items.push(item);
  }
  const lista = [...grupos.values()].map((grupo) => ({ ...grupo, total: redondear(grupo.total) })).sort((a, b) => b.total - a.total);
  res.json({
    pendiente,
    totalItems: lista.reduce((suma, grupo) => suma + grupo.cantidadItems, 0),
    totalValor: redondear(lista.reduce((suma, grupo) => suma + grupo.total, 0)),
    grupos: lista
  });
});

// Asigna centro y/o tipo a items concretos o a todo un grupo de descripcion (solo items aun pendientes del grupo).
app.post('/api/compras/clasificar', (req, res) => {
  const idCompania = companiaId(req);
  const pendiente = req.body.pendiente === 'tipo' ? 'tipo' : 'centro';
  const cambios = {};
  if (req.body.idCentroCosto !== undefined && req.body.idCentroCosto !== null) {
    cambios.idCentroCosto = validarReferenciaCatalogo(CATALOGO_CENTROS, idCompania, req.body.idCentroCosto);
  }
  if (req.body.idTipoGasto !== undefined && req.body.idTipoGasto !== null) {
    cambios.idTipoGasto = validarReferenciaCatalogo(CATALOGO_TIPOS, idCompania, req.body.idTipoGasto);
  }
  const campos = Object.keys(cambios).filter((campo) => cambios[campo] !== null);
  if (!campos.length) throw httpError(400, 'Indica el centro de costo o el tipo de gasto a asignar');

  let ids = Array.isArray(req.body.idProductoComprados) ? req.body.idProductoComprados.map((id) => numeric(id, 0)).filter((id) => id > 0) : [];
  if (!ids.length && req.body.descripcion) {
    const clave = normalizarDescripcion(req.body.descripcion);
    ids = itemsPendientesClasificacion(idCompania, pendiente)
      .filter((item) => normalizarDescripcion(item.descripcion) === clave)
      .map((item) => item.idProductoComprado);
  }
  if (!ids.length) throw httpError(400, 'No hay items para clasificar');

  const actualizar = db.prepare(`
    UPDATE productos_comprados
    SET ${campos.map((campo) => `${campo} = ?`).join(', ')}
    WHERE idProductoComprado = ?
      AND idCompra IN (SELECT idCompra FROM compras WHERE idCompania = ?)
  `);
  const actualizados = db.transaction(() => ids.reduce((total, id) => total + actualizar.run(...campos.map((campo) => cambios[campo]), id, idCompania).changes, 0))();
  res.json({ actualizados });
});

// design 003 D-05: corrige la clasificacion de un item sin tocar montos, pagos, fechas ni inventario.
app.patch('/api/compras/:id/items/:idItem', (req, res) => {
  const idCompania = companiaId(req);
  const item = db.prepare(`
    SELECT pc.* FROM productos_comprados pc
    INNER JOIN compras c ON c.idCompra = pc.idCompra
    WHERE c.idCompania = ? AND pc.idCompra = ? AND pc.idProductoComprado = ?
  `).get(idCompania, req.params.id, req.params.idItem);
  if (!item) throw httpError(404, 'Item de compra no encontrado');
  if (req.body.idCentroCosto === null || req.body.idCentroCosto === undefined || req.body.idCentroCosto === '') {
    throw httpError(400, 'El item debe tener centro de costo');
  }
  const idCentro = validarReferenciaCatalogo(CATALOGO_CENTROS, idCompania, req.body.idCentroCosto, item.idCentroCosto);
  const idTipo = req.body.idTipoGasto === undefined
    ? item.idTipoGasto
    : validarReferenciaCatalogo(CATALOGO_TIPOS, idCompania, req.body.idTipoGasto, item.idTipoGasto);
  db.prepare('UPDATE productos_comprados SET idCentroCosto = ?, idTipoGasto = ? WHERE idProductoComprado = ?').run(idCentro, idTipo, item.idProductoComprado);
  res.json(db.prepare(`${SELECT_ITEMS_COMPRA} AND pc.idProductoComprado = ?`).get(req.params.id, item.idProductoComprado));
});

app.get('/api/compras/:id', (req, res) => {
  const compra = db.prepare(`
    SELECT c.*, p.nombre AS proveedor, p.numeroTelefono, p.correo, u.nombre AS usuario
    FROM compras c
    INNER JOIN proveedores p ON p.idProveedor = c.idProveedor
    INNER JOIN usuarios u ON u.idUsuario = c.idUsuario
    WHERE c.idCompania = ? AND c.idCompra = ?
  `).get(companiaId(req), req.params.id);
  if (!compra) return res.status(404).json({ error: 'Compra no encontrada' });
  const productos = db.prepare(`${SELECT_ITEMS_COMPRA} ORDER BY pc.descripcion`).all(req.params.id);
  res.json({ ...compra, productos });
});

app.post('/api/compras', (req, res) => {
  requireFields(req.body, ['idProveedor', 'idUsuario', 'productos']);
  if (!Array.isArray(req.body.productos) || req.body.productos.length === 0) {
    return res.status(400).json({ error: 'La compra debe tener al menos un producto' });
  }

  const crearCompra = db.transaction(() => {
    const clasificacion = clasificarItemsCompra(companiaId(req), req.body.productos);
    let monto = 0;
    const productosCompra = [];

    for (const [indiceItem, item] of req.body.productos.entries()) {
      const cantidad = numeric(item.cantidadComprada || item.cantidad, 0);
      const precioCompra = numeric(item.precioCompra, 0);
      if (cantidad <= 0 || precioCompra < 0) {
        const error = new Error('La cantidad debe ser mayor que cero y el costo no puede ser negativo');
        error.status = 400;
        throw error;
      }

      const producto = item.idProducto ? db.prepare('SELECT * FROM productos WHERE idCompania = ? AND idProducto = ?').get(companiaId(req), item.idProducto) : null;
      if (item.idProducto && !producto) {
        const error = new Error(`Producto ${item.idProducto} no encontrado`);
        error.status = 404;
        throw error;
      }

      const descripcion = item.descripcion || producto?.descripcion;
      if (!descripcion) {
        const error = new Error('Cada producto comprado debe tener descripcion');
        error.status = 400;
        throw error;
      }

      const precioVenta = numeric(item.precioVenta, producto?.precioVenta || 0);
      monto += precioCompra * cantidad;
      productosCompra.push({
        idProducto: producto?.idProducto || null,
        codigoBarras: producto?.codigoBarras || item.codigoBarras || null,
        descripcion,
        precioCompra,
        precioVenta,
        cantidadComprada: cantidad,
        actualizaInventario: Boolean(producto),
        ...clasificacion[indiceItem]
      });
    }

    const pago = numeric(req.body.pago, monto);
    const compra = db.prepare(`
      INSERT INTO compras (idCompania, monto, pago, fecha, fechaRegistro, idProveedor, idUsuario)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(companiaId(req), monto, pago, normalizeDateTimeInput(req.body.fechaMovimiento || req.body.fecha), nowSql(), req.body.idProveedor, req.body.idUsuario);

    const insertarProducto = db.prepare(`
      INSERT INTO productos_comprados (
        idProducto, idCompra, codigoBarras, descripcion, precioCompra, precioVenta, cantidadComprada, idCentroCosto, idTipoGasto
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const actualizarProducto = db.prepare(`
      UPDATE productos
      SET existencia = existencia + ?, precioCompra = ?, precioVenta = ?
      WHERE idProducto = ?
    `);

    for (const producto of productosCompra) {
      insertarProducto.run(
        producto.idProducto,
        compra.lastInsertRowid,
        producto.codigoBarras,
        producto.descripcion,
        producto.precioCompra,
        producto.precioVenta,
        producto.cantidadComprada,
        producto.idCentroCosto,
        producto.idTipoGasto
      );
      if (producto.actualizaInventario) {
        actualizarProducto.run(producto.cantidadComprada, producto.precioCompra, producto.precioVenta, producto.idProducto);
      }
    }

    return compra.lastInsertRowid;
  });

  const idCompra = crearCompra();
  const compraCreada = db.prepare('SELECT * FROM compras WHERE idCompania = ? AND idCompra = ?').get(companiaId(req), idCompra);
  const productos = db.prepare(SELECT_ITEMS_COMPRA).all(idCompra);
  res.status(201).json({ ...compraCreada, productos });
});

app.put('/api/compras/:id', (req, res) => {
  requireFields(req.body, ['idProveedor', 'idUsuario', 'productos']);
  if (!Array.isArray(req.body.productos) || req.body.productos.length === 0) {
    return res.status(400).json({ error: 'La compra debe tener al menos un producto' });
  }

  const editarCompra = db.transaction(() => {
    const compraActual = db.prepare('SELECT * FROM compras WHERE idCompania = ? AND idCompra = ?').get(companiaId(req), req.params.id);
    if (!compraActual) {
      const error = new Error('Compra no encontrada');
      error.status = 404;
      throw error;
    }

    const clasificacion = clasificarItemsCompra(companiaId(req), req.body.productos, clasificacionPreviaCompra(req.params.id));
    const productosAnteriores = db.prepare(`
      SELECT idProducto, cantidadComprada
      FROM productos_comprados
      WHERE idCompra = ? AND idProducto IS NOT NULL
    `).all(req.params.id);
    const descontarExistencia = db.prepare('UPDATE productos SET existencia = existencia - ? WHERE idProducto = ?');
    for (const producto of productosAnteriores) {
      const actual = db.prepare('SELECT existencia FROM productos WHERE idProducto = ?').get(producto.idProducto);
      if (actual.existencia < producto.cantidadComprada) {
        const error = new Error('No se puede editar la compra porque ya se vendio parte del inventario comprado');
        error.status = 400;
        throw error;
      }
      descontarExistencia.run(producto.cantidadComprada, producto.idProducto);
    }

    let monto = 0;
    const productosCompra = [];

    for (const [indiceItem, item] of req.body.productos.entries()) {
      const cantidad = numeric(item.cantidadComprada || item.cantidad, 0);
      const precioCompra = numeric(item.precioCompra, 0);
      if (cantidad <= 0 || precioCompra < 0) {
        const error = new Error('La cantidad debe ser mayor que cero y el costo no puede ser negativo');
        error.status = 400;
        throw error;
      }

      const producto = item.idProducto ? db.prepare('SELECT * FROM productos WHERE idCompania = ? AND idProducto = ?').get(companiaId(req), item.idProducto) : null;
      if (item.idProducto && !producto) {
        const error = new Error(`Producto ${item.idProducto} no encontrado`);
        error.status = 404;
        throw error;
      }

      const descripcion = item.descripcion || producto?.descripcion;
      if (!descripcion) {
        const error = new Error('Cada producto comprado debe tener descripcion');
        error.status = 400;
        throw error;
      }

      const precioVenta = numeric(item.precioVenta, producto?.precioVenta || 0);
      monto += precioCompra * cantidad;
      productosCompra.push({
        idProducto: producto?.idProducto || null,
        codigoBarras: producto?.codigoBarras || item.codigoBarras || null,
        descripcion,
        precioCompra,
        precioVenta,
        cantidadComprada: cantidad,
        actualizaInventario: Boolean(producto),
        ...clasificacion[indiceItem]
      });
    }

    const pago = numeric(req.body.pago, monto);
    db.prepare(`
      UPDATE compras
      SET monto = ?, pago = ?, fecha = ?, idProveedor = ?, idUsuario = ?
      WHERE idCompania = ? AND idCompra = ?
    `).run(monto, pago, normalizeDateTimeInput(req.body.fechaMovimiento || req.body.fecha), req.body.idProveedor, req.body.idUsuario, companiaId(req), req.params.id);

    db.prepare('DELETE FROM productos_comprados WHERE idCompra = ?').run(req.params.id);

    const insertarProducto = db.prepare(`
      INSERT INTO productos_comprados (
        idProducto, idCompra, codigoBarras, descripcion, precioCompra, precioVenta, cantidadComprada, idCentroCosto, idTipoGasto
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const actualizarProducto = db.prepare(`
      UPDATE productos
      SET existencia = existencia + ?, precioCompra = ?, precioVenta = ?
      WHERE idProducto = ?
    `);

    for (const producto of productosCompra) {
      insertarProducto.run(
        producto.idProducto,
        req.params.id,
        producto.codigoBarras,
        producto.descripcion,
        producto.precioCompra,
        producto.precioVenta,
        producto.cantidadComprada,
        producto.idCentroCosto,
        producto.idTipoGasto
      );
      if (producto.actualizaInventario) {
        actualizarProducto.run(producto.cantidadComprada, producto.precioCompra, producto.precioVenta, producto.idProducto);
      }
    }
  });

  editarCompra();
  const compraEditada = db.prepare('SELECT * FROM compras WHERE idCompania = ? AND idCompra = ?').get(companiaId(req), req.params.id);
  const productos = db.prepare(SELECT_ITEMS_COMPRA).all(req.params.id);
  res.json({ ...compraEditada, productos });
});

app.delete('/api/compras/:id', (req, res) => {
  const anularCompra = db.transaction(() => {
    const compra = db.prepare('SELECT * FROM compras WHERE idCompania = ? AND idCompra = ?').get(companiaId(req), req.params.id);
    if (!compra) {
      const error = new Error('Compra no encontrada');
      error.status = 404;
      throw error;
    }

    const productos = db.prepare('SELECT idProducto, cantidadComprada FROM productos_comprados WHERE idCompra = ? AND idProducto IS NOT NULL').all(req.params.id);
    const descontarExistencia = db.prepare('UPDATE productos SET existencia = existencia - ? WHERE idProducto = ?');
    for (const producto of productos) {
      const actual = db.prepare('SELECT existencia FROM productos WHERE idProducto = ?').get(producto.idProducto);
      if (actual.existencia < producto.cantidadComprada) {
        const error = new Error('No se puede anular la compra porque ya se vendio parte del inventario');
        error.status = 400;
        throw error;
      }
      descontarExistencia.run(producto.cantidadComprada, producto.idProducto);
    }
    db.prepare('DELETE FROM compras WHERE idCompra = ?').run(req.params.id);
  });

  anularCompra();
  res.status(204).end();
});

app.get('/api/pedidos-pendientes', (req, res) => {
  const rows = db.prepare(`
    SELECT v.idVenta, v.monto, v.pago, v.estadoPago, v.estadoPreparacion, v.origen, v.nombreLlamado,
           v.fecha, v.fechaRegistro, c.nombreCompleto AS cliente, u.nombre AS usuario,
           pv.idProducto, pv.codigoBarras, pv.descripcion, pv.precioVenta, pv.cantidadVendida, pv.nota
    FROM ventas_contado v
    INNER JOIN clientes c ON c.idCliente = v.idCliente
    INNER JOIN usuarios u ON u.idUsuario = v.idUsuario
    LEFT JOIN productos_vendidos pv ON pv.idVenta = v.idVenta
    WHERE v.idCompania = ? AND v.estadoPreparacion = 'PENDIENTE'
    ORDER BY v.fecha ASC, v.idVenta ASC, pv.descripcion ASC
  `).all(companiaId(req));

  const pedidos = [];
  const byId = new Map();
  for (const row of rows) {
    if (!byId.has(row.idVenta)) {
      const pedido = {
        idVenta: row.idVenta,
        monto: row.monto,
        pago: row.pago,
        estadoPago: row.estadoPago,
        estadoPreparacion: row.estadoPreparacion,
        fecha: row.fecha,
        fechaRegistro: row.fechaRegistro,
        cliente: row.cliente,
        usuario: row.usuario,
        origen: row.origen,
        nombreLlamado: row.nombreLlamado,
        productos: [],
        items: []
      };
      byId.set(row.idVenta, pedido);
      pedidos.push(pedido);
    }

    if (row.descripcion) {
      byId.get(row.idVenta).productos.push({
        idProducto: row.idProducto,
        codigoBarras: row.codigoBarras,
        descripcion: row.descripcion,
        precioVenta: row.precioVenta,
        cantidadVendida: row.cantidadVendida,
        nota: row.nota || ''
      });
    }
  }

  // Feature 001: productos armados agrupados para cocina.
  const items = itemsDeVentas(pedidos.filter((pedido) => pedido.origen === 'GUIADA').map((pedido) => pedido.idVenta));
  for (const pedido of pedidos) {
    pedido.items = (items.get(pedido.idVenta) || []).map(({ detalle, ...item }) => ({
      ...item,
      selecciones: detalle.selecciones.filter((seleccion) => seleccion.opciones.length),
      sinIngredientes: detalle.sinIngredientes,
      adiciones: detalle.adiciones
    }));
  }

  res.json(pedidos);
});

app.post('/api/pedidos/:id/cumplido', (req, res) => {
  const result = db.prepare(`
    UPDATE ventas_contado
    SET estadoPreparacion = 'CUMPLIDO', fechaCumplido = ?
    WHERE idCompania = ? AND idVenta = ? AND estadoPreparacion = 'PENDIENTE'
  `).run(nowSql(), companiaId(req), req.params.id);

  if (result.changes === 0) {
    const venta = db.prepare('SELECT idVenta FROM ventas_contado WHERE idCompania = ? AND idVenta = ?').get(companiaId(req), req.params.id);
    if (!venta) return res.status(404).json({ error: 'Pedido no encontrado' });
  }

  res.json(db.prepare('SELECT idVenta, estadoPreparacion, fechaCumplido FROM ventas_contado WHERE idCompania = ? AND idVenta = ?').get(companiaId(req), req.params.id));
});

app.get('/api/ventas/contado', (req, res) => {
  const where = [];
  const params = [];

  if (req.query.desde) {
    where.push('date(v.fecha) >= date(?)');
    params.push(req.query.desde);
  }
  if (req.query.hasta) {
    where.push('date(v.fecha) <= date(?)');
    params.push(req.query.hasta);
  }
  if (req.query.idUsuario) {
    where.push('v.idUsuario = ?');
    params.push(req.query.idUsuario);
  }

  const productosFiltro = []
    .concat(req.query.idProducto || req.query.idProductos || [])
    .flatMap((item) => String(item).split(','))
    .map((item) => numeric(item, 0))
    .filter((item) => item > 0);

  if (productosFiltro.length > 0) {
    where.push(`EXISTS (
      SELECT 1
      FROM productos_vendidos pvf
      WHERE pvf.idVenta = v.idVenta
        AND pvf.idProducto IN (${productosFiltro.map(() => '?').join(',')})
    )`);
    params.push(...productosFiltro);
  }

  where.push('v.idCompania = ?');
  params.push(companiaId(req));

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const limiteVentas = req.query.limite === 'todos' ? 0 : Math.min(Math.max(numeric(req.query.limite, 100), 1), 5000);
  const limitSql = limiteVentas ? 'LIMIT ?' : '';
  const ventasParams = limiteVentas ? [...params, limiteVentas] : params;

  const ventas = db.prepare(`
    SELECT v.idVenta, v.monto, v.pago, v.estadoPago, (v.monto - v.pago) AS saldo,
           v.fecha, v.idCliente, v.idUsuario,
           c.nombreCompleto AS cliente, u.nombre AS usuario,
           COUNT(pv.idProducto) AS cantidadProductos
    FROM ventas_contado v
    INNER JOIN clientes c ON c.idCliente = v.idCliente
    INNER JOIN usuarios u ON u.idUsuario = v.idUsuario
    LEFT JOIN productos_vendidos pv ON pv.idVenta = v.idVenta
    ${whereSql}
    GROUP BY v.idVenta
    ORDER BY v.idVenta DESC
    ${limitSql}
  `).all(...ventasParams);

  const resumen = ventas.reduce((acc, venta) => {
    acc.total += Number(venta.monto || 0);
    acc.pago += Number(venta.pago || 0);
    acc.cantidad += 1;
    return acc;
  }, { total: 0, pago: 0, cantidad: 0 });

  let resumenItems = { totalVendido: 0, totalPagado: 0, cantidad: 0, items: [] };
  if (productosFiltro.length > 0) {
    const itemWhere = [];
    const itemParams = [];

    if (req.query.desde) {
      itemWhere.push('date(v.fecha) >= date(?)');
      itemParams.push(req.query.desde);
    }
    if (req.query.hasta) {
      itemWhere.push('date(v.fecha) <= date(?)');
      itemParams.push(req.query.hasta);
    }
    if (req.query.idUsuario) {
      itemWhere.push('v.idUsuario = ?');
      itemParams.push(req.query.idUsuario);
    }
    itemWhere.push(`pv.idProducto IN (${productosFiltro.map(() => '?').join(',')})`);
    itemParams.push(...productosFiltro);
    itemWhere.push('v.idCompania = ?');
    itemParams.push(companiaId(req));

    const itemWhereSql = `WHERE ${itemWhere.join(' AND ')}`;
    const items = db.prepare(`
      SELECT pv.idProducto,
             pv.descripcion,
             SUM(pv.cantidadVendida) AS cantidad,
             SUM(pv.precioVenta * pv.cantidadVendida) AS totalVendido,
             SUM(CASE WHEN v.pago >= v.monto THEN pv.precioVenta * pv.cantidadVendida ELSE 0 END) AS totalPagado
      FROM productos_vendidos pv
      INNER JOIN ventas_contado v ON v.idVenta = pv.idVenta
      ${itemWhereSql}
      GROUP BY pv.idProducto, pv.descripcion
      ORDER BY pv.descripcion
    `).all(...itemParams);

    const ventasPorItem = db.prepare(`
      SELECT pv.idProducto,
             pv.descripcion,
             pv.cantidadVendida AS cantidad,
             pv.precioVenta,
             pv.precioVenta * pv.cantidadVendida AS totalVendido,
             CASE WHEN v.pago >= v.monto THEN pv.precioVenta * pv.cantidadVendida ELSE 0 END AS totalPagado,
             v.idVenta,
             v.fecha,
             v.monto,
             v.pago,
             v.estadoPago,
             v.estadoPreparacion,
             c.nombreCompleto AS cliente,
             u.nombre AS usuario
      FROM productos_vendidos pv
      INNER JOIN ventas_contado v ON v.idVenta = pv.idVenta
      INNER JOIN clientes c ON c.idCliente = v.idCliente
      INNER JOIN usuarios u ON u.idUsuario = v.idUsuario
      ${itemWhereSql}
      ORDER BY pv.descripcion, v.fecha DESC, v.idVenta DESC
    `).all(...itemParams);

    const ventasByItem = ventasPorItem.reduce((acc, venta) => {
      const key = `${venta.idProducto}|${venta.descripcion}`;
      if (!acc.has(key)) acc.set(key, []);
      acc.get(key).push(venta);
      return acc;
    }, new Map());

    resumenItems = items.reduce((acc, item) => {
      const key = `${item.idProducto}|${item.descripcion}`;
      acc.totalVendido += Number(item.totalVendido || 0);
      acc.totalPagado += Number(item.totalPagado || 0);
      acc.cantidad += Number(item.cantidad || 0);
      acc.items.push({ ...item, ventas: ventasByItem.get(key) || [] });
      return acc;
    }, { totalVendido: 0, totalPagado: 0, cantidad: 0, items: [] });
  }

  if (req.query.resumen === '1') return res.json({ ventas, resumen, resumenItems });
  res.json(ventas);
});

app.get('/api/ventas/contado/:id', (req, res) => {
  const venta = db.prepare(`
    SELECT v.*, (v.monto - v.pago) AS saldo, c.nombreCompleto AS cliente, c.numeroTelefono, c.nit, c.direccion AS direccionCliente, u.nombre AS usuario
    FROM ventas_contado v
    INNER JOIN clientes c ON c.idCliente = v.idCliente
    INNER JOIN usuarios u ON u.idUsuario = v.idUsuario
    WHERE v.idCompania = ? AND v.idVenta = ?
  `).get(companiaId(req), req.params.id);
  if (!venta) return res.status(404).json({ error: 'Venta no encontrada' });

  const productos = db.prepare('SELECT * FROM productos_vendidos WHERE idVenta = ? ORDER BY descripcion').all(req.params.id);
  const pagos = db.prepare(`
    SELECT pv.*, mp.nombre AS medioPago
    FROM pagos_ventas pv
    INNER JOIN medios_pago mp ON mp.idMedioPago = pv.idMedioPago
    WHERE pv.idVenta = ?
    ORDER BY pv.idPagoVenta
  `).all(req.params.id);
  // Feature 001: productos armados de la toma guiada (vacio en ventas normales).
  const items = itemsDeVentas([venta.idVenta]).get(venta.idVenta).map(({ detalle, ...item }) => item);
  res.json({ ...venta, productos, pagos, items });
});

app.post('/api/ventas/contado/:id/imprimir', async (req, res, next) => {
  try {
    const idCompania = companiaId(req);
    const venta = ventaCompleta(idCompania, req.params.id);
    if (!venta) return res.status(404).json({ error: 'Venta no encontrada' });
    if (!printEnabled) return res.json({ ok: true, deshabilitada: true, impresiones: [] });
    const settings = getPrintSettings(idCompania);
    const impresiones = [];

    if (settings.imprimirTicketCliente) {
      await imprimirTexto(generarTicketVenta(venta, idCompania, settings));
      impresiones.push('ticket_cliente');
    }
    if (settings.imprimirComandaCocina) {
      await imprimirTexto(generarComandaCocina(venta, settings));
      impresiones.push('comanda_cocina');
    }

    res.json({ ok: true, impresora: printerName, impresiones });
  } catch (err) {
    next(err);
  }
});

app.post('/api/ventas/contado', (req, res) => {
  requireFields(req.body, ['idCliente', 'idUsuario', 'productos']);
  if (!Array.isArray(req.body.productos) || req.body.productos.length === 0) {
    return res.status(400).json({ error: 'La venta debe tener al menos un producto' });
  }

  const crearVenta = db.transaction(() => {
    let monto = 0;
    const productosVenta = [];

    for (const item of req.body.productos) {
      const cantidad = numeric(item.cantidadVendida || item.cantidad, 0);
      if (cantidad <= 0) {
        const error = new Error('La cantidad vendida debe ser mayor que cero');
        error.status = 400;
        throw error;
      }

      const producto = db.prepare('SELECT * FROM productos WHERE idCompania = ? AND idProducto = ?').get(companiaId(req), item.idProducto);
      if (!producto) {
        const error = new Error(`Producto ${item.idProducto} no encontrado`);
        error.status = 404;
        throw error;
      }
      if (producto.existencia < cantidad) {
        const error = new Error(`Existencia insuficiente para ${producto.descripcion}`);
        error.status = 400;
        throw error;
      }

      const precioVenta = numeric(item.precioVenta, producto.precioVenta);
      monto += precioVenta * cantidad;
      productosVenta.push({ ...producto, cantidadVendida: cantidad, precioVenta, nota: String(item.nota || '').trim() });
    }

    const pagoAplicado = ajustarPagosAlMonto(normalizarPagos(req.body.pagos, req.body.pago), monto);
    const pagos = pagoAplicado.pagos;
    const pago = pagoAplicado.pago;
    const estadoPago = estadoPagoDesdeMontos(monto, pago);

    const venta = db.prepare(`
      INSERT INTO ventas_contado (idCompania, monto, pago, estadoPago, fecha, fechaRegistro, idCliente, idUsuario)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(companiaId(req), monto, pago, estadoPago, normalizeDateTimeInput(req.body.fechaMovimiento || req.body.fecha), nowSql(), req.body.idCliente, req.body.idUsuario);

    const insertarProducto = db.prepare(`
      INSERT INTO productos_vendidos (
        idProducto, codigoBarras, idVenta, descripcion, precioCompra,
        precioVenta, precioVentaOriginal, cantidadVendida, nota, idLineaProducto
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const actualizarExistencia = db.prepare('UPDATE productos SET existencia = existencia - ? WHERE idProducto = ?');
    const insertarPago = db.prepare('INSERT INTO pagos_ventas (idVenta, idMedioPago, monto, referencia) VALUES (?, ?, ?, ?)');

    for (const producto of productosVenta) {
      insertarProducto.run(
        producto.idProducto,
        producto.codigoBarras,
        venta.lastInsertRowid,
        producto.descripcion,
        producto.precioCompra,
        producto.precioVenta,
        producto.precioVenta,
        producto.cantidadVendida,
        producto.nota,
        producto.idLineaProducto ?? null
      );
      actualizarExistencia.run(producto.cantidadVendida, producto.idProducto);
    }

    for (const pagoItem of pagos) {
      const medio = db.prepare('SELECT * FROM medios_pago WHERE idMedioPago = ? AND activo = 1').get(pagoItem.idMedioPago);
      if (!medio) {
        const error = new Error(`Medio de pago ${pagoItem.idMedioPago} no disponible`);
        error.status = 400;
        throw error;
      }
      insertarPago.run(venta.lastInsertRowid, pagoItem.idMedioPago, numeric(pagoItem.monto), pagoItem.referencia || null);
    }

    return { idVenta: venta.lastInsertRowid, cambio: pagoAplicado.cambio };
  });

  const resultadoVenta = crearVenta();
  const idVenta = resultadoVenta.idVenta;
  const ventaCreada = db.prepare('SELECT * FROM ventas_contado WHERE idCompania = ? AND idVenta = ?').get(companiaId(req), idVenta);
  const productos = db.prepare('SELECT * FROM productos_vendidos WHERE idVenta = ?').all(idVenta);
  res.status(201).json({ ...ventaCreada, productos, cambio: resultadoVenta.cambio });
});

app.put('/api/ventas/contado/:id', (req, res) => {
  requireFields(req.body, ['idCliente', 'idUsuario', 'productos']);
  if (!Array.isArray(req.body.productos) || req.body.productos.length === 0) {
    return res.status(400).json({ error: 'La venta debe tener al menos un producto' });
  }

  const editarVenta = db.transaction(() => {
    const ventaActual = db.prepare('SELECT * FROM ventas_contado WHERE idCompania = ? AND idVenta = ?').get(companiaId(req), req.params.id);
    if (!ventaActual) {
      const error = new Error('Venta no encontrada');
      error.status = 404;
      throw error;
    }
    // Feature 001 (D-08): las ventas guiadas se editan en la toma de pedido guiada para no perder su detalle.
    if (ventaActual.origen === 'GUIADA') {
      throw httpError(409, 'Esta venta se registro en Tomar pedido. Editala desde alli para conservar su detalle.', { code: 'VENTA_GUIADA' });
    }

    const productosAnteriores = db.prepare('SELECT idProducto, cantidadVendida, idLineaProducto FROM productos_vendidos WHERE idVenta = ?').all(req.params.id);
    // design 002 D-03: los productos que ya estaban en la venta conservan la linea con que se vendieron.
    const lineaAnteriorPorProducto = new Map(productosAnteriores.map((producto) => [producto.idProducto, producto.idLineaProducto]));
    const devolverExistencia = db.prepare('UPDATE productos SET existencia = existencia + ? WHERE idProducto = ?');
    for (const producto of productosAnteriores) {
      devolverExistencia.run(producto.cantidadVendida, producto.idProducto);
    }

    let monto = 0;
    const productosVenta = [];

    for (const item of req.body.productos) {
      const cantidad = numeric(item.cantidadVendida || item.cantidad, 0);
      if (cantidad <= 0) {
        const error = new Error('La cantidad vendida debe ser mayor que cero');
        error.status = 400;
        throw error;
      }

      const producto = db.prepare('SELECT * FROM productos WHERE idCompania = ? AND idProducto = ?').get(companiaId(req), item.idProducto);
      if (!producto) {
        const error = new Error(`Producto ${item.idProducto} no encontrado`);
        error.status = 404;
        throw error;
      }
      if (producto.existencia < cantidad) {
        const error = new Error(`Existencia insuficiente para ${producto.descripcion}`);
        error.status = 400;
        throw error;
      }

      const precioVenta = numeric(item.precioVenta, producto.precioVenta);
      monto += precioVenta * cantidad;
      productosVenta.push({ ...producto, cantidadVendida: cantidad, precioVenta, nota: String(item.nota || '').trim() });
    }

    let pagosExistentes = db.prepare('SELECT * FROM pagos_ventas WHERE idVenta = ? ORDER BY idPagoVenta').all(req.params.id);
    const insertarPago = db.prepare('INSERT INTO pagos_ventas (idVenta, idMedioPago, monto, referencia) VALUES (?, ?, ?, ?)');
    if (pagosExistentes.length === 0 && numeric(ventaActual.pago, 0) > 0) {
      const efectivo = db.prepare("SELECT idMedioPago FROM medios_pago WHERE idCompania = ? AND lower(nombre) = 'efectivo' ORDER BY idMedioPago LIMIT 1").get(companiaId(req));
      insertarPago.run(req.params.id, efectivo?.idMedioPago || 1, numeric(ventaActual.pago, 0), 'Pago historico registrado antes de editar la venta');
      pagosExistentes = db.prepare('SELECT * FROM pagos_ventas WHERE idVenta = ? ORDER BY idPagoVenta').all(req.params.id);
    }
    const pagoExistente = pagosExistentes.reduce((sum, pago) => sum + numeric(pago.monto), 0);
    const exceso = Math.max(pagoExistente - monto, 0);
    let totalDevolucion = 0;
    let devoluciones = [];

    if (exceso > 0) {
      devoluciones = normalizarDevolucionesVenta(req.body.devoluciones);
      totalDevolucion = devoluciones.reduce((sum, devolucion) => sum + numeric(devolucion.monto), 0);
      if (devoluciones.length === 0 || Math.abs(totalDevolucion - exceso) > 0.01) {
        const error = new Error(`La venta queda con ${exceso} pagados de mas. Debes confirmar la devolucion antes de guardar.`);
        error.status = 409;
        error.payload = { requiereDevolucion: true, exceso, pagoActual: pagoExistente, nuevoTotal: monto };
        throw error;
      }
    }

    const pago = Math.max(pagoExistente - totalDevolucion, 0);
    const estadoPago = estadoPagoDesdeMontos(monto, pago);

    db.prepare(`
      UPDATE ventas_contado
      SET monto = ?, pago = ?, estadoPago = ?, fecha = ?, idCliente = ?, idUsuario = ?
      WHERE idCompania = ? AND idVenta = ?
    `).run(monto, pago, estadoPago, normalizeDateTimeInput(req.body.fechaMovimiento || req.body.fecha), req.body.idCliente, req.body.idUsuario, companiaId(req), req.params.id);

    db.prepare('DELETE FROM productos_vendidos WHERE idVenta = ?').run(req.params.id);

    const insertarProducto = db.prepare(`
      INSERT INTO productos_vendidos (
        idProducto, codigoBarras, idVenta, descripcion, precioCompra,
        precioVenta, precioVentaOriginal, cantidadVendida, nota, idLineaProducto
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const actualizarExistencia = db.prepare('UPDATE productos SET existencia = existencia - ? WHERE idProducto = ?');
    for (const producto of productosVenta) {
      insertarProducto.run(
        producto.idProducto,
        producto.codigoBarras,
        req.params.id,
        producto.descripcion,
        producto.precioCompra,
        producto.precioVenta,
        producto.precioVenta,
        producto.cantidadVendida,
        producto.nota,
        lineaAnteriorPorProducto.get(producto.idProducto) ?? producto.idLineaProducto ?? null
      );
      actualizarExistencia.run(producto.cantidadVendida, producto.idProducto);
    }

    for (const devolucion of devoluciones) {
      const medio = db.prepare('SELECT * FROM medios_pago WHERE idMedioPago = ? AND activo = 1').get(devolucion.idMedioPago);
      if (!medio) {
        const error = new Error(`Medio de pago ${devolucion.idMedioPago} no disponible`);
        error.status = 400;
        throw error;
      }
      const referencia = devolucion.referencia || `Devolucion por ajuste de venta ${req.params.id}`;
      insertarPago.run(req.params.id, devolucion.idMedioPago, -numeric(devolucion.monto), referencia);
    }

    return { cambio: 0, devolucion: totalDevolucion, pagoActual: pagoExistente, nuevoTotal: monto };
  });

  const resultadoVenta = editarVenta();
  const ventaEditada = db.prepare('SELECT * FROM ventas_contado WHERE idCompania = ? AND idVenta = ?').get(companiaId(req), req.params.id);
  const productos = db.prepare('SELECT * FROM productos_vendidos WHERE idVenta = ?').all(req.params.id);
  res.json({ ...ventaEditada, productos, ...resultadoVenta });
});
app.post('/api/ventas/contado/:id/pagos', (req, res) => {
  requireFields(req.body, ['pagos']);
  if (!Array.isArray(req.body.pagos) || req.body.pagos.length === 0) {
    return res.status(400).json({ error: 'Debe indicar al menos un pago' });
  }

  const registrarPagos = db.transaction(() => {
    const venta = db.prepare('SELECT * FROM ventas_contado WHERE idCompania = ? AND idVenta = ?').get(companiaId(req), req.params.id);
    if (!venta) {
      const error = new Error('Venta no encontrada');
      error.status = 404;
      throw error;
    }

    const pagos = normalizarPagos(req.body.pagos, 0);
    if (pagos.length === 0) {
      const error = new Error('Debe indicar pagos validos');
      error.status = 400;
      throw error;
    }

    const totalNuevoPago = pagos.reduce((sum, item) => sum + numeric(item.monto), 0);
    const saldoActual = Math.max(numeric(venta.monto) - numeric(venta.pago), 0);
    if (totalNuevoPago > saldoActual) {
      const error = new Error('El pago no puede superar el saldo pendiente de la venta');
      error.status = 400;
      throw error;
    }

    const insertarPago = db.prepare('INSERT INTO pagos_ventas (idVenta, idMedioPago, monto, referencia) VALUES (?, ?, ?, ?)');
    let nuevoPago = numeric(venta.pago, 0);

    for (const pagoItem of pagos) {
      const medio = db.prepare('SELECT * FROM medios_pago WHERE idMedioPago = ? AND activo = 1').get(pagoItem.idMedioPago);
      if (!medio) {
        const error = new Error(`Medio de pago ${pagoItem.idMedioPago} no disponible`);
        error.status = 400;
        throw error;
      }
      insertarPago.run(req.params.id, pagoItem.idMedioPago, numeric(pagoItem.monto), pagoItem.referencia || null);
      nuevoPago += numeric(pagoItem.monto);
    }

    db.prepare('UPDATE ventas_contado SET pago = ?, estadoPago = ? WHERE idCompania = ? AND idVenta = ?')
      .run(nuevoPago, estadoPagoDesdeMontos(venta.monto, nuevoPago), companiaId(req), req.params.id);
  });

  registrarPagos();
  const ventaActualizada = db.prepare('SELECT *, (monto - pago) AS saldo FROM ventas_contado WHERE idVenta = ?').get(req.params.id);
  const pagos = db.prepare(`
    SELECT pv.*, mp.nombre AS medioPago
    FROM pagos_ventas pv
    INNER JOIN medios_pago mp ON mp.idMedioPago = pv.idMedioPago
    WHERE pv.idVenta = ?
    ORDER BY pv.idPagoVenta
  `).all(req.params.id);
  res.status(201).json({ ...ventaActualizada, pagos });
});
app.delete('/api/ventas/contado/:id', (req, res) => {
  const anularVenta = db.transaction(() => {
    const venta = db.prepare('SELECT * FROM ventas_contado WHERE idCompania = ? AND idVenta = ?').get(companiaId(req), req.params.id);
    if (!venta) {
      const error = new Error('Venta no encontrada');
      error.status = 404;
      throw error;
    }

    const productos = db.prepare('SELECT idProducto, cantidadVendida FROM productos_vendidos WHERE idVenta = ?').all(req.params.id);
    const devolverExistencia = db.prepare('UPDATE productos SET existencia = existencia + ? WHERE idProducto = ?');
    for (const producto of productos) {
      devolverExistencia.run(producto.cantidadVendida, producto.idProducto);
    }
    db.prepare('DELETE FROM ventas_contado WHERE idVenta = ?').run(req.params.id);
  });

  anularVenta();
  res.status(204).end();
});

app.post('/api/ingresos', (req, res) => {
  requireFields(req.body, ['monto', 'descripcion', 'idUsuario']);
  const result = db.prepare('INSERT INTO ingresos (monto, descripcion, fecha, idUsuario) VALUES (?, ?, ?, ?)').run(numeric(req.body.monto), req.body.descripcion, nowSql(), req.body.idUsuario);
  res.status(201).json(db.prepare('SELECT * FROM ingresos WHERE idIngreso = ?').get(result.lastInsertRowid));
});

app.post('/api/egresos', (req, res) => {
  requireFields(req.body, ['monto', 'descripcion', 'idUsuario']);
  const result = db.prepare('INSERT INTO egresos (monto, descripcion, fecha, idUsuario) VALUES (?, ?, ?, ?)').run(numeric(req.body.monto), req.body.descripcion, nowSql(), req.body.idUsuario);
  res.status(201).json(db.prepare('SELECT * FROM egresos WHERE idEgreso = ?').get(result.lastInsertRowid));
});

app.get('/api/admin/backup', async (req, res, next) => {
  const tmpPath = path.join(dataDir, `backup-${Date.now()}.sqlite`);
  try {
    await db.backup(tmpPath);
    const stamp = nowSql().replace(/[: ]/g, '-');
    res.download(tmpPath, `dela-pos-${stamp}.sqlite`, () => fs.rmSync(tmpPath, { force: true }));
  } catch (err) {
    fs.rmSync(tmpPath, { force: true });
    next(err);
  }
});

app.post('/api/admin/restaurar', express.raw({ type: 'application/octet-stream', limit: '200mb' }), (req, res) => {
  if (!restoreKey) return res.status(403).json({ error: 'Restauracion deshabilitada: configura RESTORE_KEY' });
  const key = String(req.headers['x-restore-key'] || '');
  if (!verifyPassword(key, restoreKey)) {
    return res.status(403).json({ error: 'Clave de restauracion invalida' });
  }
  if (!Buffer.isBuffer(req.body) || !req.body.subarray(0, 16).toString('latin1').startsWith('SQLite format 3')) {
    return res.status(400).json({ error: 'El archivo no es una base SQLite valida' });
  }

  const tmpPath = path.join(dataDir, `restore-upload-${Date.now()}.sqlite`);
  fs.writeFileSync(tmpPath, req.body);
  let resumen;
  try {
    const candidate = new Database(tmpPath, { readonly: true });
    try {
      const integrity = candidate.pragma('integrity_check', { simple: true });
      if (integrity !== 'ok') throw new Error(`integrity_check: ${integrity}`);
      const tablas = ['usuarios', 'productos', 'ventas_contado', 'compras'];
      resumen = Object.fromEntries(tablas.map((tabla) => [tabla, candidate.prepare(`SELECT COUNT(*) AS total FROM ${tabla}`).get().total]));
    } finally {
      candidate.close();
    }
  } catch (err) {
    fs.rmSync(tmpPath, { force: true });
    return res.status(400).json({ error: `Base invalida: ${err.message}` });
  }

  fs.renameSync(tmpPath, pendingRestorePath);
  res.json({ ok: true, resumen, mensaje: 'Base recibida. El servidor se reinicia para aplicarla.' });
  res.on('finish', () => {
    db.close();
    process.exit(1); // codigo != 0 para que Railway reinicie aun con politica ON_FAILURE
  });
});

if (fs.existsSync(frontendDist)) {
  app.use(express.static(frontendDist, { index: false }));
  app.get(/^(?!\/api(\/|$)).*/, (req, res) => {
    res.sendFile(path.join(frontendDist, 'index.html'));
  });
}

app.use((err, req, res, next) => {
  const status = err.status || 500;
  res.status(status).json({ error: err.message || 'Error interno', ...(err.payload || {}) });
});
function normalizarDevolucionesVenta(devoluciones) {
  if (!Array.isArray(devoluciones)) return [];
  return devoluciones
    .map((devolucion) => ({
      idMedioPago: devolucion.idMedioPago,
      monto: numeric(devolucion.monto),
      referencia: devolucion.referencia || ''
    }))
    .filter((devolucion) => devolucion.idMedioPago && devolucion.monto > 0);
}
function normalizarPagos(pagos, pagoAnterior) {
  if (Array.isArray(pagos)) {
    return pagos
      .map((pago) => ({
        idMedioPago: pago.idMedioPago,
        monto: numeric(pago.monto),
        referencia: pago.referencia || ''
      }))
      .filter((pago) => pago.idMedioPago && pago.monto > 0);
  }

  const montoAnterior = numeric(pagoAnterior);
  if (montoAnterior <= 0) return [];
  const efectivo = db.prepare("SELECT idMedioPago FROM medios_pago WHERE nombre = 'Efectivo'").get();
  return [{ idMedioPago: efectivo?.idMedioPago || 1, monto: montoAnterior, referencia: '' }];
}

function ajustarPagosAlMonto(pagos, montoVenta) {
  const totalRecibido = pagos.reduce((sum, item) => sum + numeric(item.monto), 0);
  let restante = Math.max(numeric(montoVenta), 0);
  const pagosAplicados = [];

  for (const pago of pagos) {
    if (restante <= 0) break;
    const montoAplicado = Math.min(numeric(pago.monto), restante);
    if (montoAplicado > 0) {
      pagosAplicados.push({ ...pago, monto: montoAplicado });
      restante -= montoAplicado;
    }
  }

  const pago = pagosAplicados.reduce((sum, item) => sum + numeric(item.monto), 0);
  return {
    pagos: pagosAplicados,
    pago,
    recibido: totalRecibido,
    cambio: Math.max(totalRecibido - pago, 0)
  };
}
function estadoPagoDesdeMontos(monto, pago) {
  if (pago <= 0) return 'PENDIENTE';
  if (pago < monto) return 'PARCIAL';
  return 'PAGADA';
}

function ventaCompleta(idCompania, idVenta) {
  const venta = db.prepare(`
    SELECT v.*, (v.monto - v.pago) AS saldo, c.nombreCompleto AS cliente, c.numeroTelefono, c.nit, c.direccion AS direccionCliente, u.nombre AS usuario
    FROM ventas_contado v
    INNER JOIN clientes c ON c.idCliente = v.idCliente
    INNER JOIN usuarios u ON u.idUsuario = v.idUsuario
    WHERE v.idCompania = ? AND v.idVenta = ?
  `).get(idCompania, idVenta);
  if (!venta) return null;

  const productos = db.prepare('SELECT * FROM productos_vendidos WHERE idVenta = ? ORDER BY descripcion').all(idVenta);
  const pagos = db.prepare(`
    SELECT pv.*, mp.nombre AS medioPago
    FROM pagos_ventas pv
    INNER JOIN medios_pago mp ON mp.idMedioPago = pv.idMedioPago
    WHERE pv.idVenta = ?
    ORDER BY pv.idPagoVenta
  `).all(idVenta);
  return { ...venta, productos, pagos };
}

function getCompanySetting(idCompania, clave, fallback) {
  const row = db.prepare('SELECT valor FROM comun WHERE clave = ?').get(`${clave}_${idCompania}`);
  return row?.valor ?? fallback;
}

function setCompanySetting(idCompania, clave, valor) {
  db.prepare(`
    INSERT INTO comun (clave, valor, idCompania)
    VALUES (?, ?, ?)
    ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor, idCompania = excluded.idCompania
  `).run(`${clave}_${idCompania}`, String(valor), idCompania);
}


function getPrintSettings(idCompania) {
  return {
    width: Math.min(Math.max(numeric(getCompanySetting(idCompania, 'IMPRESION_WIDTH', '35'), 35), 28), 48),
    imprimirTicketCliente: getCompanySetting(idCompania, 'IMPRESION_TICKET_CLIENTE', '1') === '1',
    imprimirComandaCocina: getCompanySetting(idCompania, 'IMPRESION_COMANDA_COCINA', '0') === '1'
  };
}

function generarTicketVenta(venta, idCompania, settings = getPrintSettings(idCompania)) {
  const empresa = db.prepare('SELECT * FROM empresa WHERE idCompania = ? ORDER BY idEmpresa LIMIT 1').get(idCompania) || {};
  const nombreEmpresa = (empresa.nombre || 'Dela Crepes').trim();
  const telefono = (empresa.telefono || '').trim();
  const direccion = (empresa.direccion || '').trim();
  const mensaje = (empresa.mensajePersonal || 'Gracias por tu compra').trim();
  const width = settings.width;
  const productWidth = Math.max(width - 17, 12);
  const line = '='.repeat(width);
  const dash = '-'.repeat(width);
  const rows = [];

  rows.push(line);
  rows.push(center(nombreEmpresa.toUpperCase(), width));
  rows.push(center('Dela POS', width));
  if (telefono) rows.push(center(telefono, width));
  if (direccion) rows.push(center(direccion, width));
  rows.push(line);
  rows.push(`Venta: ${String(venta.idVenta).padStart(6, '0')}`);
  rows.push(`Fecha mov.: ${formatTicketDate(venta.fecha)}`);
  rows.push(`Fecha reg.: ${formatTicketDate(venta.fechaRegistro)}`);
  for (const clienteLine of wrapText(`Cliente: ${venta.cliente}`, width)) rows.push(clienteLine);
  if (venta.nit) rows.push(`NIT: ${venta.nit}`);
  if (venta.direccionCliente) {
    for (const direccionLine of wrapText(`Direccion: ${venta.direccionCliente}`, width)) rows.push(direccionLine);
  }
  rows.push(`Atendio: ${venta.usuario}`);
  rows.push(dash);
  rows.push(`${'PRODUCTO'.padEnd(productWidth)}${'CANT'.padStart(5)}${'TOTAL'.padStart(12)}`);
  rows.push(dash);

  for (const producto of venta.productos) {
    const cantidad = Number(producto.cantidadVendida || 0);
    const total = Number(producto.precioVenta || 0) * cantidad;
    const wrapped = wrapText(producto.descripcion, productWidth);
    rows.push(`${wrapped[0].padEnd(productWidth)}${formatQty(cantidad).padStart(5)}${formatMoney(total).padStart(12)}`);
    for (const extraLine of wrapped.slice(1)) rows.push(extraLine);
    if (producto.nota) rows.push(`  Nota: ${producto.nota}`);
    rows.push('');
  }

  rows.push(dash);
  rows.push(labelMoney('Subtotal', venta.monto, width));
  rows.push(labelMoney('Pagado', venta.pago, width));
  rows.push(labelMoney('Cambio', Math.max(Number(venta.pago || 0) - Number(venta.monto || 0), 0), width));
  rows.push(labelMoney('Saldo', Math.max(Number(venta.monto || 0) - Number(venta.pago || 0), 0), width));

  if (venta.pagos?.length) {
    rows.push(dash);
    rows.push('Pago:');
    for (const pago of venta.pagos) rows.push(labelMoney(pago.medioPago || 'Pago', pago.monto, width));
  }

  rows.push(line);
  rows.push(center(mensaje, width));
  rows.push(line);
  rows.push('\n\n\n');

  return `${rows.join('\n')}\x1dV\x00`;
}

function generarComandaCocina(venta, settings = { width: 35 }) {
  const width = settings.width;
  const line = '*'.repeat(width);
  const dash = '-'.repeat(width);
  const rows = [];

  rows.push(line);
  rows.push(center('COCINA', width));
  rows.push(line);
  rows.push(`Venta: ${String(venta.idVenta).padStart(6, '0')}`);
  rows.push(`Hora: ${formatTicketDate(venta.fecha)}`);
  rows.push(`Cliente: ${venta.cliente}`);
  rows.push(dash);

  for (const producto of venta.productos) {
    const cantidad = formatQty(producto.cantidadVendida);
    const lines = wrapText(`${cantidad} x ${producto.descripcion}`, width);
    rows.push(...lines);
    if (producto.nota) {
      const noteLines = wrapText(producto.nota.toUpperCase(), width - 4);
      for (const noteLine of noteLines) rows.push(`    ${noteLine}`);
    }
    rows.push('');
  }

  rows.push(dash);
  rows.push('\n\n\n');
  return `${rows.join('\n')}\x1dV\x00`;
}

function imprimirTexto(texto) {
  return new Promise((resolve, reject) => {
    const child = spawn('lp', ['-d', printerName], { stdio: ['pipe', 'ignore', 'pipe'] });
    let stderr = '';

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', (err) => {
      err.status = 500;
      err.message = `No se pudo ejecutar lp: ${err.message}`;
      reject(err);
    });
    child.on('close', (code) => {
      if (code === 0) return resolve();
      const err = new Error(stderr.trim() || `lp termino con codigo ${code}`);
      err.status = 500;
      reject(err);
    });

    child.stdin.write(texto, 'binary');
    child.stdin.end();
  });
}

function center(text, width) {
  const value = String(text || '').slice(0, width);
  const left = Math.max(Math.floor((width - value.length) / 2), 0);
  return `${' '.repeat(left)}${value}`;
}

function wrapText(text, width) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines = [];
  let current = '';
  for (const word of words) {
    if (!current) {
      current = word;
    } else if (`${current} ${word}`.length <= width) {
      current = `${current} ${word}`;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines.length ? lines : [''];
}

function formatQty(value) {
  const number = Number(value || 0);
  return Number.isInteger(number) ? String(number) : number.toFixed(2);
}

function formatMoney(value) {
  return new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 }).format(Number(value || 0));
}

function labelMoney(label, value, width) {
  const amount = formatMoney(value);
  return `${String(label).padEnd(Math.max(width - amount.length, 1))}${amount}`;
}

function formatTicketDate(value) {
  if (!value) return '';
  const [datePart, timePart = ''] = String(value).replace('T', ' ').split(' ');
  const [year, month, day] = datePart.split('-');
  const [hour = '00', minute = '00'] = timePart.split(':');
  if (!year || !month || !day) return String(value);
  return `${day}/${month}/${year} ${hour}:${minute}`;
}

app.listen(port, () => {
  console.log(`API escuchando en http://localhost:${port}`);
});

