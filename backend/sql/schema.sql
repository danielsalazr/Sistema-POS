CREATE TABLE IF NOT EXISTS centros_costo (
  idCentroCosto INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  idCompania INTEGER NOT NULL,
  nombre TEXT NOT NULL,
  activo INTEGER NOT NULL DEFAULT 1,
  fechaRegistro TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_centros_costo_nombre ON centros_costo (idCompania, nombre COLLATE NOCASE);

CREATE TABLE IF NOT EXISTS tipos_gasto (
  idTipoGasto INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  idCompania INTEGER NOT NULL,
  nombre TEXT NOT NULL,
  activo INTEGER NOT NULL DEFAULT 1,
  fechaRegistro TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_tipos_gasto_nombre ON tipos_gasto (idCompania, nombre COLLATE NOCASE);

CREATE TABLE IF NOT EXISTS lineas_producto (
  idLineaProducto INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  idCompania INTEGER NOT NULL,
  nombre TEXT NOT NULL,
  activa INTEGER NOT NULL DEFAULT 1,
  fechaRegistro TEXT,
  idCentroCosto INTEGER REFERENCES centros_costo (idCentroCosto)
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_lineas_producto_nombre ON lineas_producto (idCompania, nombre COLLATE NOCASE);

CREATE TABLE IF NOT EXISTS productos (
  idProducto INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  idCompania INTEGER,
  codigoBarras TEXT UNIQUE,
  descripcion TEXT NOT NULL,
  precioCompra REAL NOT NULL,
  precioVenta REAL NOT NULL,
  existencia REAL NOT NULL,
  stock REAL NOT NULL,
  idLineaProducto INTEGER REFERENCES lineas_producto (idLineaProducto)
);

CREATE TABLE IF NOT EXISTS companias (
  idCompania INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  nombre TEXT NOT NULL UNIQUE,
  activa INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS clientes (
  idCliente INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  idCompania INTEGER,
  nombreCompleto TEXT NOT NULL,
  numeroTelefono TEXT NOT NULL,
  nit TEXT DEFAULT '',
  direccion TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS proveedores (
  idProveedor INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  nombre TEXT NOT NULL,
  numeroTelefono TEXT,
  correo TEXT,
  direccion TEXT
);

CREATE TABLE IF NOT EXISTS personas_financieras (
  idPersonaFinanciera INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  idCompania INTEGER,
  nombre TEXT NOT NULL,
  relacion TEXT NOT NULL,
  numeroTelefono TEXT,
  notas TEXT
);

CREATE TABLE IF NOT EXISTS prestamos_aportes (
  idMovimiento INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  idCompania INTEGER,
  idPersonaFinanciera INTEGER NOT NULL,
  tipo TEXT NOT NULL,
  monto REAL NOT NULL,
  fecha TEXT NOT NULL,
  descripcion TEXT,
  idUsuario INTEGER NOT NULL,
  FOREIGN KEY (idPersonaFinanciera) REFERENCES personas_financieras (idPersonaFinanciera) ON DELETE RESTRICT ON UPDATE CASCADE,
  FOREIGN KEY (idUsuario) REFERENCES usuarios (idUsuario) ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS subsanaciones_prestamos_aportes (
  idSubsanacion INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  idMovimiento INTEGER NOT NULL,
  monto REAL NOT NULL,
  fecha TEXT NOT NULL,
  idMedioPago INTEGER,
  referencia TEXT,
  descripcion TEXT,
  idUsuario INTEGER NOT NULL,
  FOREIGN KEY (idMovimiento) REFERENCES prestamos_aportes (idMovimiento) ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY (idMedioPago) REFERENCES medios_pago (idMedioPago) ON DELETE SET NULL ON UPDATE CASCADE,
  FOREIGN KEY (idUsuario) REFERENCES usuarios (idUsuario) ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS usuarios (
  idUsuario INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  nombre TEXT NOT NULL UNIQUE,
  contrasena TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS permisos (
  idPermiso INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  clave TEXT NOT NULL UNIQUE,
  descripcion TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS permisos_usuarios (
  idUsuario INTEGER NOT NULL,
  idPermiso INTEGER NOT NULL,
  FOREIGN KEY (idUsuario) REFERENCES usuarios (idUsuario) ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY (idPermiso) REFERENCES permisos (idPermiso) ON DELETE CASCADE ON UPDATE CASCADE,
  UNIQUE (idUsuario, idPermiso)
);

CREATE TABLE IF NOT EXISTS ventas_contado (
  idVenta INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  monto REAL NOT NULL,
  pago REAL NOT NULL DEFAULT 0,
  estadoPago TEXT NOT NULL DEFAULT 'PAGADA',
  estadoPreparacion TEXT NOT NULL DEFAULT 'PENDIENTE',
  fecha TEXT NOT NULL,
  fechaRegistro TEXT,
  fechaCumplido TEXT,
  idCliente INTEGER NOT NULL,
  idUsuario INTEGER NOT NULL,
  origen TEXT NOT NULL DEFAULT 'VENTAS',
  nombreLlamado TEXT NOT NULL DEFAULT '',
  FOREIGN KEY (idCliente) REFERENCES clientes (idCliente) ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY (idUsuario) REFERENCES usuarios (idUsuario) ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS medios_pago (
  idMedioPago INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  idCompania INTEGER,
  nombre TEXT NOT NULL,
  activo INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS pagos_ventas (
  idPagoVenta INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  idVenta INTEGER NOT NULL,
  idMedioPago INTEGER NOT NULL,
  monto REAL NOT NULL,
  referencia TEXT,
  FOREIGN KEY (idVenta) REFERENCES ventas_contado (idVenta) ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY (idMedioPago) REFERENCES medios_pago (idMedioPago) ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS productos_vendidos (
  idProducto INTEGER NOT NULL,
  codigoBarras TEXT,
  idVenta INTEGER NOT NULL,
  descripcion TEXT NOT NULL,
  precioCompra REAL NOT NULL,
  precioVenta REAL NOT NULL,
  precioVentaOriginal REAL NOT NULL,
  cantidadVendida REAL NOT NULL,
  nota TEXT,
  idLineaProducto INTEGER REFERENCES lineas_producto (idLineaProducto),
  idItemPedido INTEGER REFERENCES items_pedido (idItemPedido) ON DELETE CASCADE,
  FOREIGN KEY (idVenta) REFERENCES ventas_contado (idVenta) ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS compras (
  idCompra INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  monto REAL NOT NULL,
  pago REAL NOT NULL DEFAULT 0,
  fecha TEXT NOT NULL,
  fechaRegistro TEXT,
  idProveedor INTEGER NOT NULL,
  idUsuario INTEGER NOT NULL,
  FOREIGN KEY (idProveedor) REFERENCES proveedores (idProveedor) ON DELETE RESTRICT ON UPDATE CASCADE,
  FOREIGN KEY (idUsuario) REFERENCES usuarios (idUsuario) ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS productos_comprados (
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
);

CREATE TABLE IF NOT EXISTS apartados (
  idApartado INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  monto REAL NOT NULL,
  pago REAL NOT NULL DEFAULT 0,
  abonado REAL NOT NULL,
  anticipo REAL NOT NULL,
  fecha TEXT NOT NULL,
  fechaVencimiento TEXT NOT NULL,
  idCliente INTEGER NOT NULL,
  idUsuario INTEGER NOT NULL,
  FOREIGN KEY (idCliente) REFERENCES clientes (idCliente) ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY (idUsuario) REFERENCES usuarios (idUsuario) ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS productos_apartados (
  idApartado INTEGER NOT NULL,
  idProducto INTEGER NOT NULL,
  codigoBarras TEXT,
  descripcion TEXT NOT NULL,
  precioVenta REAL NOT NULL,
  precioVentaOriginal REAL NOT NULL,
  precioCompra REAL NOT NULL,
  cantidadVendida REAL NOT NULL,
  FOREIGN KEY (idApartado) REFERENCES apartados (idApartado) ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY (idProducto) REFERENCES productos (idProducto) ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS abonos (
  idAbono INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  monto REAL NOT NULL,
  pago REAL NOT NULL DEFAULT 0,
  fecha TEXT NOT NULL,
  idApartado INTEGER NOT NULL,
  idUsuario INTEGER NOT NULL,
  FOREIGN KEY (idApartado) REFERENCES apartados (idApartado) ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY (idUsuario) REFERENCES usuarios (idUsuario) ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS ingresos (
  idIngreso INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  monto REAL NOT NULL,
  descripcion TEXT NOT NULL,
  fecha TEXT NOT NULL,
  idUsuario INTEGER NOT NULL,
  FOREIGN KEY (idUsuario) REFERENCES usuarios (idUsuario) ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS egresos (
  idEgreso INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  monto REAL NOT NULL,
  descripcion TEXT NOT NULL,
  fecha TEXT NOT NULL,
  idUsuario INTEGER NOT NULL,
  FOREIGN KEY (idUsuario) REFERENCES usuarios (idUsuario) ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS empresa (
  idEmpresa INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  idCompania INTEGER,
  nombre TEXT,
  direccion TEXT,
  telefono TEXT,
  mensajePersonal TEXT
);

CREATE TABLE IF NOT EXISTS comun (
  clave TEXT PRIMARY KEY,
  valor TEXT,
  idCompania INTEGER
);

CREATE INDEX IF NOT EXISTS idVenta_indice ON productos_vendidos (idVenta);
CREATE INDEX IF NOT EXISTS clave_permiso ON permisos (clave);

-- Feature 004: configuracion del menu (categorias, productos con variantes, opciones, grupos y recetas).
-- Solo tablas nuevas; las variantes y las adiciones se enlazan con productos existentes (design 004 D-01, D-12).
CREATE TABLE IF NOT EXISTS categorias_menu (
  idCategoriaMenu INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  idCompania INTEGER NOT NULL,
  nombre TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#1976d2',
  icono TEXT NOT NULL DEFAULT 'mdi-silverware-fork-knife',
  orden INTEGER NOT NULL DEFAULT 0,
  activa INTEGER NOT NULL DEFAULT 1,
  fechaRegistro TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_categorias_menu_nombre ON categorias_menu (idCompania, nombre COLLATE NOCASE);

CREATE TABLE IF NOT EXISTS productos_menu (
  idProductoMenu INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  idCompania INTEGER NOT NULL,
  idCategoriaMenu INTEGER NOT NULL REFERENCES categorias_menu (idCategoriaMenu) ON DELETE RESTRICT,
  nombre TEXT NOT NULL,
  descripcion TEXT NOT NULL DEFAULT '',
  orden INTEGER NOT NULL DEFAULT 0,
  activo INTEGER NOT NULL DEFAULT 1,
  fechaRegistro TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_productos_menu_nombre ON productos_menu (idCompania, nombre COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS ix_productos_menu_categoria ON productos_menu (idCategoriaMenu);

CREATE TABLE IF NOT EXISTS variantes_producto_menu (
  idVariante INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  idCompania INTEGER NOT NULL,
  idProductoMenu INTEGER NOT NULL REFERENCES productos_menu (idProductoMenu) ON DELETE CASCADE,
  idProducto INTEGER REFERENCES productos (idProducto) ON DELETE RESTRICT,
  nombreCorto TEXT NOT NULL DEFAULT '',
  orden INTEGER NOT NULL DEFAULT 0,
  agotado INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_variantes_producto ON variantes_producto_menu (idProductoMenu, idProducto);
CREATE INDEX IF NOT EXISTS ix_variantes_producto ON variantes_producto_menu (idProducto);

CREATE TABLE IF NOT EXISTS opciones_menu (
  idOpcion INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  idCompania INTEGER NOT NULL,
  nombre TEXT NOT NULL,
  tipo TEXT NOT NULL CHECK (tipo IN ('INGREDIENTE', 'TOPPING', 'SALSA', 'ADICION')),
  sabor TEXT NOT NULL CHECK (sabor IN ('DULCE', 'SALADA')),
  idProducto INTEGER REFERENCES productos (idProducto) ON DELETE RESTRICT,
  activo INTEGER NOT NULL DEFAULT 1,
  agotado INTEGER NOT NULL DEFAULT 0,
  fechaRegistro TEXT,
  CHECK (tipo <> 'ADICION' OR idProducto IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_opciones_menu_nombre ON opciones_menu (idCompania, tipo, nombre COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS ix_opciones_producto ON opciones_menu (idProducto);

CREATE TABLE IF NOT EXISTS grupos_opciones (
  idGrupoOpciones INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  idCompania INTEGER NOT NULL,
  nombre TEXT NOT NULL,
  tipo TEXT NOT NULL CHECK (tipo IN ('SELECCION', 'ADICIONES')),
  activo INTEGER NOT NULL DEFAULT 1,
  fechaRegistro TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_grupos_opciones_nombre ON grupos_opciones (idCompania, nombre COLLATE NOCASE);

CREATE TABLE IF NOT EXISTS grupos_opciones_items (
  idGrupoOpciones INTEGER NOT NULL REFERENCES grupos_opciones (idGrupoOpciones) ON DELETE CASCADE,
  idOpcion INTEGER NOT NULL REFERENCES opciones_menu (idOpcion) ON DELETE RESTRICT,
  idCompania INTEGER NOT NULL,
  orden INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (idGrupoOpciones, idOpcion)
);
CREATE INDEX IF NOT EXISTS ix_grupos_items_opcion ON grupos_opciones_items (idOpcion);

CREATE TABLE IF NOT EXISTS productos_menu_grupos (
  idProductoMenuGrupo INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  idCompania INTEGER NOT NULL,
  idProductoMenu INTEGER NOT NULL REFERENCES productos_menu (idProductoMenu) ON DELETE CASCADE,
  idGrupoOpciones INTEGER NOT NULL REFERENCES grupos_opciones (idGrupoOpciones) ON DELETE RESTRICT,
  orden INTEGER NOT NULL DEFAULT 0,
  incluidas INTEGER NOT NULL DEFAULT 0,
  minimo INTEGER NOT NULL DEFAULT 0,
  permiteRepetir INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_productos_menu_grupos ON productos_menu_grupos (idProductoMenu, idGrupoOpciones);

CREATE TABLE IF NOT EXISTS productos_menu_grupo_variantes (
  idProductoMenuGrupo INTEGER NOT NULL REFERENCES productos_menu_grupos (idProductoMenuGrupo) ON DELETE CASCADE,
  idVariante INTEGER NOT NULL REFERENCES variantes_producto_menu (idVariante) ON DELETE CASCADE,
  idCompania INTEGER NOT NULL,
  incluidas INTEGER NOT NULL,
  minimo INTEGER NOT NULL,
  PRIMARY KEY (idProductoMenuGrupo, idVariante)
);

CREATE TABLE IF NOT EXISTS recetas_producto_menu (
  idProductoMenu INTEGER NOT NULL REFERENCES productos_menu (idProductoMenu) ON DELETE CASCADE,
  idOpcion INTEGER NOT NULL REFERENCES opciones_menu (idOpcion) ON DELETE RESTRICT,
  idCompania INTEGER NOT NULL,
  removible INTEGER NOT NULL DEFAULT 1,
  orden INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (idProductoMenu, idOpcion)
);
CREATE INDEX IF NOT EXISTS ix_recetas_opcion ON recetas_producto_menu (idOpcion);

-- Feature 001: productos armados de la toma de pedido guiada (agrupan renglones de productos_vendidos
-- y guardan la copia de lo elegido). Las columnas origen, nombreLlamado e idItemPedido se agregan
-- a bases existentes en db.js.
CREATE TABLE IF NOT EXISTS items_pedido (
  idItemPedido INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  idCompania INTEGER NOT NULL,
  idVenta INTEGER NOT NULL REFERENCES ventas_contado (idVenta) ON DELETE CASCADE,
  orden INTEGER NOT NULL DEFAULT 0,
  idProductoMenu INTEGER,
  idVariante INTEGER,
  nombre TEXT NOT NULL,
  variante TEXT NOT NULL DEFAULT '',
  cantidad REAL NOT NULL,
  precioUnitario REAL NOT NULL,
  total REAL NOT NULL,
  detalle TEXT NOT NULL,
  resumen TEXT NOT NULL DEFAULT '',
  nota TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS ix_items_pedido_venta ON items_pedido (idVenta);
