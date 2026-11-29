import Database from 'better-sqlite3';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashPassword, isHashedPassword } from './auth.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const dataDir = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.resolve(__dirname, '..', 'data');
export const dbPath = path.join(dataDir, 'sublime-pos.sqlite');
export const pendingRestorePath = path.join(dataDir, 'restore-pending.sqlite');
const schemaPath = path.resolve(__dirname, '..', 'sql', 'schema.sql');

fs.mkdirSync(dataDir, { recursive: true });
applyPendingRestore();

function applyPendingRestore() {
  if (!fs.existsSync(pendingRestorePath)) return;
  if (fs.existsSync(dbPath)) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    fs.renameSync(dbPath, path.join(dataDir, `sublime-pos.before-restore-${stamp}.sqlite`));
  }
  for (const suffix of ['-wal', '-shm', '-journal']) fs.rmSync(`${dbPath}${suffix}`, { force: true });
  fs.renameSync(pendingRestorePath, dbPath);
  console.log('Base de datos restaurada desde restore-pending.sqlite');
}

export const db = new Database(dbPath);
db.pragma('foreign_keys = ON');
db.exec(fs.readFileSync(schemaPath, 'utf8'));
// Feature 004 (menu): sus 9 tablas son nuevas y se crean en schema.sql con IF NOT EXISTS; no requieren ALTER aqui.

db.prepare('INSERT OR IGNORE INTO companias (idCompania, nombre, activa) VALUES (1, ?, 1)').run('Dela Crepes');

const tablesWithCompany = [
  'productos',
  'clientes',
  'proveedores',
  'personas_financieras',
  'usuarios',
  'ventas_contado',
  'compras',
  'ingresos',
  'egresos',
  'empresa',
  'comun',
  'medios_pago',
  'prestamos_aportes'
];

for (const table of tablesWithCompany) {
  const exists = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
  if (!exists) continue;
  const columns = db.prepare(`PRAGMA table_info(${table})`).all().map((column) => column.name);
  if (!columns.includes('idCompania')) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN idCompania INTEGER DEFAULT 1`);
    db.exec(`UPDATE ${table} SET idCompania = 1 WHERE idCompania IS NULL`);
  }
}

const clientesColumns = db.prepare('PRAGMA table_info(clientes)').all().map((column) => column.name);
if (clientesColumns.length && !clientesColumns.includes('nit')) {
  db.exec("ALTER TABLE clientes ADD COLUMN nit TEXT DEFAULT ''");
}
if (clientesColumns.length && !clientesColumns.includes('direccion')) {
  db.exec("ALTER TABLE clientes ADD COLUMN direccion TEXT DEFAULT ''");
}

const empresaSql = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'empresa'").get()?.sql || '';
if (empresaSql.includes('CHECK (idEmpresa = 1)')) {
  db.exec('ALTER TABLE empresa RENAME TO empresa_old');
  db.exec(`
    CREATE TABLE empresa (
      idEmpresa INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
      idCompania INTEGER,
      nombre TEXT,
      direccion TEXT,
      telefono TEXT,
      mensajePersonal TEXT
    )
  `);
  db.exec(`
    INSERT INTO empresa (idCompania, nombre, direccion, telefono, mensajePersonal)
    SELECT COALESCE(idCompania, 1), nombre, direccion, telefono, mensajePersonal
    FROM empresa_old
  `);
  db.exec('DROP TABLE empresa_old');
}

const mediosPagoSql = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'medios_pago'").get()?.sql || '';
if (mediosPagoSql.includes('UNIQUE')) {
  db.exec('ALTER TABLE medios_pago RENAME TO medios_pago_old');
  db.exec(`
    CREATE TABLE medios_pago (
      idMedioPago INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
      idCompania INTEGER,
      nombre TEXT NOT NULL,
      activo INTEGER NOT NULL DEFAULT 1
    )
  `);
  db.exec(`
    INSERT INTO medios_pago (idMedioPago, idCompania, nombre, activo)
    SELECT idMedioPago, COALESCE(idCompania, 1), nombre, activo
    FROM medios_pago_old
  `);
  db.exec('DROP TABLE medios_pago_old');
}

const ventasColumns = db.prepare('PRAGMA table_info(ventas_contado)').all().map((column) => column.name);
if (!ventasColumns.includes('estadoPago')) {
  db.exec("ALTER TABLE ventas_contado ADD COLUMN estadoPago TEXT NOT NULL DEFAULT 'PAGADA'");
  db.exec(`
    UPDATE ventas_contado
    SET estadoPago = CASE
      WHEN pago <= 0 THEN 'PENDIENTE'
      WHEN pago < monto THEN 'PARCIAL'
      ELSE 'PAGADA'
    END
  `);
}
if (!ventasColumns.includes('fechaRegistro')) {
  db.exec('ALTER TABLE ventas_contado ADD COLUMN fechaRegistro TEXT');
  db.exec('UPDATE ventas_contado SET fechaRegistro = fecha WHERE fechaRegistro IS NULL');
}
if (!ventasColumns.includes('estadoPreparacion')) {
  db.exec("ALTER TABLE ventas_contado ADD COLUMN estadoPreparacion TEXT NOT NULL DEFAULT 'PENDIENTE'");
  db.exec("UPDATE ventas_contado SET estadoPreparacion = 'CUMPLIDO' WHERE estadoPreparacion = 'PENDIENTE'");
}
if (!ventasColumns.includes('fechaCumplido')) {
  db.exec('ALTER TABLE ventas_contado ADD COLUMN fechaCumplido TEXT');
  db.exec("UPDATE ventas_contado SET fechaCumplido = COALESCE(fechaRegistro, fecha) WHERE estadoPreparacion = 'CUMPLIDO' AND fechaCumplido IS NULL");
}

const productosVendidosColumns = db.prepare('PRAGMA table_info(productos_vendidos)').all().map((column) => column.name);
if (productosVendidosColumns.length && !productosVendidosColumns.includes('nota')) {
  db.exec("ALTER TABLE productos_vendidos ADD COLUMN nota TEXT DEFAULT ''");
}

const comprasColumns = db.prepare('PRAGMA table_info(compras)').all().map((column) => column.name);
if (comprasColumns.length && !comprasColumns.includes('fechaRegistro')) {
  db.exec('ALTER TABLE compras ADD COLUMN fechaRegistro TEXT');
  db.exec('UPDATE compras SET fechaRegistro = fecha WHERE fechaRegistro IS NULL');
}

const productosCompradosColumns = db.prepare('PRAGMA table_info(productos_comprados)').all();
const idProductoCompra = productosCompradosColumns.find((column) => column.name === 'idProducto');
if (idProductoCompra?.notnull) {
  db.exec('ALTER TABLE productos_comprados RENAME TO productos_comprados_old');
  db.exec(`
    CREATE TABLE productos_comprados (
      idProducto INTEGER,
      idCompra INTEGER NOT NULL,
      codigoBarras TEXT,
      descripcion TEXT NOT NULL,
      precioCompra REAL NOT NULL,
      precioVenta REAL NOT NULL,
      cantidadComprada REAL NOT NULL,
      FOREIGN KEY (idCompra) REFERENCES compras (idCompra) ON DELETE CASCADE ON UPDATE CASCADE,
      FOREIGN KEY (idProducto) REFERENCES productos (idProducto) ON DELETE RESTRICT ON UPDATE CASCADE
    )
  `);
  db.exec(`
    INSERT INTO productos_comprados (
      idProducto, idCompra, codigoBarras, descripcion, precioCompra, precioVenta, cantidadComprada
    )
    SELECT idProducto, idCompra, codigoBarras, descripcion, precioCompra, precioVenta, cantidadComprada
    FROM productos_comprados_old
  `);
  db.exec('DROP TABLE productos_comprados_old');
}

// Feature 002: linea de producto actual (productos) y snapshot de la linea al vender (productos_vendidos).
for (const table of ['productos', 'productos_vendidos']) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all().map((column) => column.name);
  if (!columns.includes('idLineaProducto')) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN idLineaProducto INTEGER REFERENCES lineas_producto (idLineaProducto)`);
  }
}
db.exec('CREATE INDEX IF NOT EXISTS ix_productos_linea ON productos (idLineaProducto)');
db.exec('CREATE INDEX IF NOT EXISTS ix_productos_vendidos_linea ON productos_vendidos (idLineaProducto)');

// Feature 003: centro de costo por linea de producto.
const lineasProductoColumns = db.prepare('PRAGMA table_info(lineas_producto)').all().map((column) => column.name);
if (!lineasProductoColumns.includes('idCentroCosto')) {
  db.exec('ALTER TABLE lineas_producto ADD COLUMN idCentroCosto INTEGER REFERENCES centros_costo (idCentroCosto)');
}

// Feature 003 (design D-01): productos_comprados gana PK propia, idCentroCosto e idTipoGasto.
// Se reconstruye la tabla conservando cada fila (idProductoComprado = rowid anterior) y se verifica
// conteo y suma antes de confirmar: si no cuadra, la transaccion se revierte y la app no arranca.
const productosCompradosActual = db.prepare('PRAGMA table_info(productos_comprados)').all().map((column) => column.name);
if (!productosCompradosActual.includes('idProductoComprado')) {
  const control = () => db.prepare('SELECT COUNT(*) AS filas, COALESCE(SUM(precioCompra * cantidadComprada), 0) AS total FROM productos_comprados').get();
  const antes = control();
  db.pragma('foreign_keys = OFF');
  try {
    db.transaction(() => {
      db.exec('ALTER TABLE productos_comprados RENAME TO productos_comprados_old');
      db.exec(`
        CREATE TABLE productos_comprados (
          idProductoComprado INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
          idProducto INTEGER,
          idCompra INTEGER NOT NULL,
          codigoBarras TEXT,
          descripcion TEXT NOT NULL,
          precioCompra REAL NOT NULL,
          precioVenta REAL NOT NULL,
          cantidadComprada REAL NOT NULL,
          idCentroCosto INTEGER,
          idTipoGasto INTEGER,
          FOREIGN KEY (idCompra) REFERENCES compras (idCompra) ON DELETE CASCADE ON UPDATE CASCADE,
          FOREIGN KEY (idProducto) REFERENCES productos (idProducto) ON DELETE RESTRICT ON UPDATE CASCADE,
          FOREIGN KEY (idCentroCosto) REFERENCES centros_costo (idCentroCosto) ON DELETE RESTRICT,
          FOREIGN KEY (idTipoGasto) REFERENCES tipos_gasto (idTipoGasto) ON DELETE RESTRICT
        )
      `);
      db.exec(`
        INSERT INTO productos_comprados (
          idProductoComprado, idProducto, idCompra, codigoBarras, descripcion, precioCompra, precioVenta, cantidadComprada
        )
        SELECT rowid, idProducto, idCompra, codigoBarras, descripcion, precioCompra, precioVenta, cantidadComprada
        FROM productos_comprados_old
        ORDER BY rowid
      `);
      const despues = control();
      if (despues.filas !== antes.filas || Math.abs(despues.total - antes.total) > 0.001) {
        throw new Error(`Migracion de productos_comprados no cuadra: antes ${antes.filas}/${antes.total}, despues ${despues.filas}/${despues.total}`);
      }
      db.exec('DROP TABLE productos_comprados_old');
    })();
  } finally {
    db.pragma('foreign_keys = ON');
  }
  const errores = db.pragma('foreign_key_check(productos_comprados)');
  if (errores.length) throw new Error(`productos_comprados quedo con ${errores.length} referencias invalidas`);
  console.log(`Migracion productos_comprados aplicada: ${antes.filas} items, total ${antes.total}`);
}
db.exec('CREATE INDEX IF NOT EXISTS ix_productos_comprados_compra ON productos_comprados (idCompra)');
db.exec('CREATE INDEX IF NOT EXISTS ix_productos_comprados_centro ON productos_comprados (idCentroCosto)');
db.exec('CREATE INDEX IF NOT EXISTS ix_productos_comprados_tipo ON productos_comprados (idTipoGasto)');

const defaults = db.transaction(() => {
  db.prepare('INSERT OR IGNORE INTO clientes (idCliente, idCompania, nombreCompleto, numeroTelefono, nit, direccion) VALUES (1, 1, ?, ?, ?, ?)').run('Mostrador', '0000000000', '', '');
  db.prepare('INSERT INTO empresa (idCompania, nombre, direccion, telefono, mensajePersonal) SELECT 1, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM empresa WHERE idCompania = 1)').run('', '', '', '');
  db.prepare('INSERT OR IGNORE INTO usuarios (idUsuario, nombre, contrasena) VALUES (1, ?, ?)').run('admin', hashPassword(process.env.ADMIN_PASSWORD || 'admin'));

  const permisos = [
    ['RegistrarVentaContado', 'Hacer ventas al contado e imprimir tickets'],
    ['RegistrarApartado', 'Hacer apartados y abonos'],
    ['VerReporteCaja', 'Ver reporte de caja'],
    ['VerUsuarios', 'Ver usuarios'],
    ['RegistrarUsuario', 'Agregar usuarios'],
    ['VerAjustes', 'Ver ajustes'],
    ['CambiarAjustes', 'Cambiar ajustes'],
    ['VerGraficas', 'Ver graficas'],
    ['RegistrarIngreso', 'Registrar ingreso'],
    ['RegistrarEgreso', 'Registrar egreso'],
    ['VerVentasContado', 'Ver ventas al contado'],
    ['VerApartados', 'Ver apartados'],
    ['VerClientes', 'Ver clientes'],
    ['RegistrarCliente', 'Registrar cliente'],
    ['ActualizarCliente', 'Actualizar cliente'],
    ['EliminarCliente', 'Eliminar cliente'],
    ['VerProductos', 'Ver productos'],
    ['RegistrarProducto', 'Registrar producto'],
    ['ActualizarProducto', 'Actualizar producto'],
    ['EliminarProducto', 'Eliminar producto'],
    ['ModificarYVerPermisos', 'Modificar permisos']
  ];

  const insertPermiso = db.prepare('INSERT OR IGNORE INTO permisos (clave, descripcion) VALUES (?, ?)');
  const linkPermiso = db.prepare('INSERT OR IGNORE INTO permisos_usuarios (idUsuario, idPermiso) SELECT 1, idPermiso FROM permisos WHERE clave = ?');
  for (const permiso of permisos) {
    insertPermiso.run(...permiso);
    linkPermiso.run(permiso[0]);
  }

  const comun = [
    ['NOMBRE_IMPRESORA', ''],
    ['CREATED_BY', 'reconstruccion'],
    ['MODO_IMPRESION_CODIGOS', 'codigo'],
    ['MODO_LECTURA_CODIGOS', 'codigo'],
    ['NUMERO_COPIAS_TICKET_CONTADO', '1'],
    ['NUMERO_COPIAS_TICKET_APARTADO', '1'],
    ['NUMERO_COPIAS_TICKET_ABONO', '1']
  ];
  const insertComun = db.prepare('INSERT OR IGNORE INTO comun (clave, valor) VALUES (?, ?)');
  for (const item of comun) insertComun.run(...item);

  const mediosPago = ['Efectivo', 'Tarjeta', 'Transferencia'];
  const insertMedioPago = db.prepare('INSERT INTO medios_pago (idCompania, nombre, activo) SELECT 1, ?, 1 WHERE NOT EXISTS (SELECT 1 FROM medios_pago WHERE idCompania = 1 AND lower(nombre) = lower(?))');
  for (const medio of mediosPago) insertMedioPago.run(medio, medio);
});

defaults();

const hashLegacyPasswords = db.transaction(() => {
  const update = db.prepare('UPDATE usuarios SET contrasena = ? WHERE idUsuario = ?');
  for (const usuario of db.prepare('SELECT idUsuario, contrasena FROM usuarios').all()) {
    if (!isHashedPassword(usuario.contrasena)) update.run(hashPassword(usuario.contrasena), usuario.idUsuario);
  }
});
hashLegacyPasswords();

// Feature 001: origen y nombre de llamado de la venta, y agrupacion de renglones por producto armado.
const ventasContadoColumnas001 = db.prepare('PRAGMA table_info(ventas_contado)').all().map((column) => column.name);
if (!ventasContadoColumnas001.includes('origen')) {
  db.exec("ALTER TABLE ventas_contado ADD COLUMN origen TEXT NOT NULL DEFAULT 'VENTAS'");
}
if (!ventasContadoColumnas001.includes('nombreLlamado')) {
  db.exec("ALTER TABLE ventas_contado ADD COLUMN nombreLlamado TEXT NOT NULL DEFAULT ''");
}
const productosVendidosColumnas001 = db.prepare('PRAGMA table_info(productos_vendidos)').all().map((column) => column.name);
if (!productosVendidosColumnas001.includes('idItemPedido')) {
  db.exec('ALTER TABLE productos_vendidos ADD COLUMN idItemPedido INTEGER REFERENCES items_pedido (idItemPedido) ON DELETE CASCADE');
}
db.exec('CREATE INDEX IF NOT EXISTS ix_productos_vendidos_item ON productos_vendidos (idItemPedido)');

export function getAuthSecret() {
  if (process.env.AUTH_SECRET) return process.env.AUTH_SECRET;
  const stored = db.prepare("SELECT valor FROM comun WHERE clave = 'AUTH_SECRET'").get()?.valor;
  if (stored) return stored;
  const generated = randomBytes(32).toString('hex');
  db.prepare("INSERT INTO comun (clave, valor) VALUES ('AUTH_SECRET', ?)").run(generated);
  return generated;
}
