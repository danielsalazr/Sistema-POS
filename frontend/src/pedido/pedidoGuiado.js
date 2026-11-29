// Estado y reglas de la toma de pedido guiada (feature 001, design D-09, D-10, D-11).
// Todo sale de la carta de la 004 (/api/menu/carta): aqui no hay ningun producto, grupo ni categoria
// escrito a mano. Las reglas replican las del servidor (design §6.1) para responder al instante;
// el servidor vuelve a validar y es quien fija el precio final.

import { computed, reactive, watch } from 'vue';
import { api } from '../api.js';
import { session } from '../session.js';

const estado = reactive({
  carta: null,
  cargandoCarta: false,
  errorCarta: '',
  items: [], // { clave, entrada, problemas: [] }
  armado: null, // producto que se esta armando
  paso: 0,
  idVentaEditando: null,
  ventaEditando: null, // { pago, pagos, idCliente, ... } cuando se edita una venta registrada
  nombreLlamado: '',
  idCliente: null
});

let contador = 0;
const nuevaClave = () => `i${Date.now()}-${(contador += 1)}`;
const claveAlmacen = () => `dela-pos-pedido-guiado-${session.compania?.idCompania || 1}`;

// --- Carta ---

const productosPorId = computed(() => new Map((estado.carta?.categorias || [])
  .flatMap((categoria) => categoria.productos.map((producto) => [producto.idProductoMenu, { ...producto, categoria }]))));

async function cargarCarta() {
  estado.cargandoCarta = true;
  estado.errorCarta = '';
  try {
    estado.carta = await api.get('/menu/carta');
    revisarItems();
  } catch (err) {
    estado.errorCarta = err.message;
  } finally {
    estado.cargandoCarta = false;
  }
}

// --- Descripcion, validacion y precio de una entrada (mismas reglas que el servidor) ---

function reglaDe(paso, idVariante) {
  return paso.reglas[idVariante] || Object.values(paso.reglas)[0] || { incluidas: 0, minimo: 0 };
}

function contar(ids) {
  const conteo = new Map();
  for (const id of ids) conteo.set(id, (conteo.get(id) || 0) + 1);
  return conteo;
}

export function describirEntrada(entrada) {
  const problemas = [];
  const producto = productosPorId.value.get(entrada.idProductoMenu);
  if (!producto) {
    return {
      nombre: entrada.nombre || 'Producto', variante: entrada.variante || '', resumen: entrada.resumen || '',
      precioUnitario: entrada.precioUnitario || 0, total: entrada.total || 0, problemas: ['Ya no está disponible en el menú']
    };
  }
  const variante = producto.variantes.length === 1 ? producto.variantes[0] : producto.variantes.find((item) => item.idVariante === entrada.idVariante);
  if (!variante) problemas.push('El tamaño ya no está disponible');
  const partes = [];
  for (const paso of producto.pasos.filter((item) => item.tipo === 'SELECCION')) {
    const ids = entrada.selecciones.find((seleccion) => seleccion.idGrupoOpciones === paso.idGrupoOpciones)?.opciones || [];
    const regla = reglaDe(paso, variante?.idVariante);
    if (ids.length > regla.incluidas) problemas.push(`${paso.nombre}: sobra${ids.length - regla.incluidas > 1 ? 'n' : ''} ${ids.length - regla.incluidas}`);
    else if (ids.length < regla.minimo) problemas.push(`${paso.nombre}: elige ${regla.minimo - ids.length} más`);
    const nombres = [];
    for (const [idOpcion, veces] of contar(ids)) {
      const opcion = paso.opciones.find((item) => item.idOpcion === idOpcion);
      if (!opcion) problemas.push(`${paso.nombre}: una opción ya no está disponible`);
      else nombres.push(veces > 1 ? `${opcion.nombre} ×${veces}` : opcion.nombre);
    }
    if (nombres.length) partes.push(`${paso.nombre}: ${nombres.join(', ')}`);
  }
  const sin = entrada.sinIngredientes
    .map((idOpcion) => producto.ingredientes.find((item) => item.idOpcion === idOpcion))
    .filter(Boolean);
  if (sin.length !== entrada.sinIngredientes.length) problemas.push('Un ingrediente ya no está en la receta');
  if (sin.length) partes.push(`Sin ${sin.map((ingrediente) => ingrediente.nombre.toLowerCase()).join(', ')}`);
  const disponibles = (producto.pasos.find((paso) => paso.tipo === 'ADICIONES')?.grupos || []).flatMap((grupo) => grupo.opciones);
  let precioAdiciones = 0;
  for (const adicion of entrada.adiciones) {
    const opcion = disponibles.find((item) => item.idOpcion === adicion.idOpcion);
    if (!opcion) {
      problemas.push('Una adición ya no está disponible');
      continue;
    }
    precioAdiciones += Number(opcion.precio) * adicion.cantidad;
    partes.push(`+ ${opcion.nombre}${adicion.cantidad > 1 ? ` ×${adicion.cantidad}` : ''}`);
  }
  const precioUnitario = Number(variante?.precio || 0) + precioAdiciones;
  return {
    nombre: producto.nombre,
    variante: producto.variantes.length > 1 ? (variante?.nombreCorto || '') : '',
    resumen: partes.join(' · '),
    precioUnitario,
    total: precioUnitario * entrada.cantidad,
    color: producto.categoria?.color,
    problemas
  };
}

function revisarItems() {
  for (const item of estado.items) item.problemas = describirEntrada(item.entrada).problemas;
}

const itemsDescritos = computed(() => estado.items.map((item) => ({ ...item, ...describirEntrada(item.entrada) })));
const total = computed(() => itemsDescritos.value.reduce((suma, item) => suma + item.total, 0));
const cantidadProductos = computed(() => estado.items.reduce((suma, item) => suma + item.entrada.cantidad, 0));
const hayProblemas = computed(() => itemsDescritos.value.some((item) => item.problemas.length));

// --- Armado de un producto ---

const productoArmado = computed(() => (estado.armado ? productosPorId.value.get(estado.armado.idProductoMenu) : null));
const pasos = computed(() => (productoArmado.value ? [...productoArmado.value.pasos, { tipo: 'CONFIRMAR' }] : []));
const pasoActual = computed(() => pasos.value[estado.paso] || null);

function entradaVacia(producto) {
  return {
    idProductoMenu: producto.idProductoMenu,
    idVariante: producto.variantes.length === 1 ? producto.variantes[0].idVariante : null,
    cantidad: 1,
    nota: '',
    selecciones: producto.pasos.filter((paso) => paso.tipo === 'SELECCION').map((paso) => ({ idGrupoOpciones: paso.idGrupoOpciones, opciones: [] })),
    sinIngredientes: [],
    adiciones: []
  };
}

// Solo lectura (para validar y pintar sin modificar el estado).
function opcionesElegidas(idGrupoOpciones) {
  return estado.armado?.selecciones.find((item) => item.idGrupoOpciones === idGrupoOpciones)?.opciones || [];
}

function seleccionDe(idGrupoOpciones) {
  let seleccion = estado.armado.selecciones.find((item) => item.idGrupoOpciones === idGrupoOpciones);
  if (!seleccion) {
    seleccion = { idGrupoOpciones, opciones: [] };
    estado.armado.selecciones.push(seleccion);
  }
  return seleccion;
}

// Validez de un paso del producto que se arma (design §6.1).
function estadoPaso(paso) {
  if (!estado.armado || !paso) return { valido: false };
  if (paso.tipo === 'VARIANTE') return { valido: Boolean(estado.armado.idVariante), mensaje: 'Elige un tamaño' };
  if (paso.tipo === 'SELECCION') {
    const regla = reglaDe(paso, estado.armado.idVariante);
    const n = opcionesElegidas(paso.idGrupoOpciones).length;
    if (n > regla.incluidas) return { valido: false, excede: n - regla.incluidas, regla, n, mensaje: `Sobra${n - regla.incluidas > 1 ? 'n' : ''} ${n - regla.incluidas}: quita ${n - regla.incluidas > 1 ? 'algunas' : 'una'}` };
    if (n < regla.minimo) return { valido: false, regla, n, mensaje: `Elige ${regla.minimo === regla.incluidas ? regla.minimo : `al menos ${regla.minimo}`}` };
    return { valido: true, regla, n };
  }
  if (paso.tipo === 'CONFIRMAR') {
    const invalido = pasos.value.slice(0, -1).findIndex((item) => !estadoPaso(item).valido);
    return { valido: invalido < 0 && estado.armado.cantidad >= 1, pasoInvalido: invalido };
  }
  return { valido: true };
}

const armadoDescrito = computed(() => (estado.armado ? describirEntrada(estado.armado) : null));

function iniciarProducto(producto) {
  const entrada = entradaVacia(producto);
  if (producto.simple) {
    agregarItem(entrada);
    return 'agregado';
  }
  estado.armado = { ...entrada, clave: null };
  estado.paso = 0;
  return 'armando';
}

function irAPaso(indice) {
  if (indice >= 0 && indice < pasos.value.length) estado.paso = indice;
}

function siguiente() {
  if (estadoPaso(pasoActual.value).valido) irAPaso(estado.paso + 1);
}

function atras() {
  if (estado.paso === 0) cancelarArmado();
  else irAPaso(estado.paso - 1);
}

function elegirVariante(idVariante) {
  estado.armado.idVariante = idVariante;
  siguiente();
}

// Tocar una opcion: la elige o la quita. Con una sola incluida obligatoria, reemplaza y avanza.
function alternarOpcion(paso, idOpcion) {
  const seleccion = seleccionDe(paso.idGrupoOpciones);
  const regla = reglaDe(paso, estado.armado.idVariante);
  const indice = seleccion.opciones.indexOf(idOpcion);
  if (indice >= 0) {
    seleccion.opciones.splice(indice, 1);
    return;
  }
  if (regla.incluidas === 1) {
    seleccion.opciones = [idOpcion];
    if (regla.minimo === 1) siguiente();
    return;
  }
  if (seleccion.opciones.length < regla.incluidas) seleccion.opciones.push(idOpcion);
}

function cambiarOpcion(paso, idOpcion, delta) {
  const seleccion = seleccionDe(paso.idGrupoOpciones);
  if (delta > 0) {
    if (seleccion.opciones.length < reglaDe(paso, estado.armado.idVariante).incluidas) seleccion.opciones.push(idOpcion);
  } else {
    const indice = seleccion.opciones.lastIndexOf(idOpcion);
    if (indice >= 0) seleccion.opciones.splice(indice, 1);
  }
}

function alternarIngrediente(idOpcion) {
  const lista = estado.armado.sinIngredientes;
  const indice = lista.indexOf(idOpcion);
  if (indice >= 0) lista.splice(indice, 1);
  else lista.push(idOpcion);
}

function cambiarAdicion(idOpcion, delta) {
  const lista = estado.armado.adiciones;
  const actual = lista.find((adicion) => adicion.idOpcion === idOpcion);
  if (!actual && delta > 0) lista.push({ idOpcion, cantidad: 1 });
  else if (actual) {
    actual.cantidad = Math.min(20, actual.cantidad + delta);
    if (actual.cantidad <= 0) lista.splice(lista.indexOf(actual), 1);
  }
}

function confirmarArmado() {
  if (!estadoPaso({ tipo: 'CONFIRMAR' }).valido) return false;
  const { clave, ...entrada } = estado.armado;
  const copia = JSON.parse(JSON.stringify(entrada));
  copia.nota = copia.nota.trim();
  if (clave) {
    const item = estado.items.find((registro) => registro.clave === clave);
    if (item) {
      item.entrada = copia;
      item.problemas = [];
    }
  } else agregarItem(copia);
  estado.armado = null;
  estado.paso = 0;
  return true;
}

function cancelarArmado() {
  estado.armado = null;
  estado.paso = 0;
}

// --- Pedido en curso ---

function agregarItem(entrada) {
  estado.items.push({ clave: nuevaClave(), entrada, problemas: [] });
}

function editarItem(clave) {
  const item = estado.items.find((registro) => registro.clave === clave);
  if (!item || !productosPorId.value.get(item.entrada.idProductoMenu)) return false;
  estado.armado = { ...JSON.parse(JSON.stringify(item.entrada)), clave };
  estado.paso = pasos.value.length - 1; // Confirmar: desde ahi se salta a cualquier paso.
  return true;
}

function duplicarItem(clave) {
  const indice = estado.items.findIndex((registro) => registro.clave === clave);
  if (indice < 0) return;
  estado.items.splice(indice + 1, 0, { clave: nuevaClave(), entrada: JSON.parse(JSON.stringify(estado.items[indice].entrada)), problemas: [] });
}

function quitarItem(clave) {
  estado.items = estado.items.filter((registro) => registro.clave !== clave);
}

function cambiarCantidadItem(clave, delta) {
  const item = estado.items.find((registro) => registro.clave === clave);
  if (!item) return;
  item.entrada.cantidad = Math.max(1, Math.min(99, item.entrada.cantidad + delta));
}

function vaciarPedido() {
  estado.items = [];
  estado.armado = null;
  estado.paso = 0;
  estado.idVentaEditando = null;
  estado.ventaEditando = null;
  estado.nombreLlamado = '';
  estado.idCliente = null;
}

function marcarProblemas(problemas) {
  for (const problema of problemas || []) {
    const item = estado.items[problema.indice];
    if (item && !item.problemas.includes(problema.mensaje)) item.problemas.push(problema.mensaje);
  }
}

// Cuerpo para el servidor: solo identificadores y cantidades (D-04).
function itemsParaServidor() {
  return estado.items.map(({ entrada }) => ({
    idProductoMenu: entrada.idProductoMenu,
    idVariante: entrada.idVariante,
    cantidad: entrada.cantidad,
    nota: entrada.nota,
    selecciones: entrada.selecciones.filter((seleccion) => seleccion.opciones.length),
    sinIngredientes: entrada.sinIngredientes,
    adiciones: entrada.adiciones
  }));
}

async function cargarVentaParaEditar(idVenta) {
  const venta = await api.get(`/pedidos-guiados/${idVenta}`);
  vaciarPedido();
  estado.idVentaEditando = venta.idVenta;
  estado.ventaEditando = venta;
  estado.nombreLlamado = venta.nombreLlamado || '';
  estado.idCliente = venta.idCliente;
  estado.items = venta.items.map((entrada) => ({
    clave: nuevaClave(),
    entrada: {
      idProductoMenu: entrada.idProductoMenu,
      idVariante: entrada.idVariante,
      cantidad: entrada.cantidad,
      nota: entrada.nota || '',
      selecciones: entrada.selecciones,
      sinIngredientes: entrada.sinIngredientes,
      adiciones: entrada.adiciones,
      // Para mostrar algo legible si el producto ya no esta en la carta.
      nombre: entrada.nombre, variante: entrada.variante, resumen: entrada.resumen, precioUnitario: entrada.precioUnitario, total: entrada.total
    },
    problemas: []
  }));
  revisarItems();
}

// --- Respaldo local (D-09) ---

function restaurar() {
  try {
    const guardado = JSON.parse(sessionStorage.getItem(claveAlmacen()) || 'null');
    if (guardado && Array.isArray(guardado.items) && !estado.items.length && !estado.idVentaEditando) {
      estado.items = guardado.items;
      estado.nombreLlamado = guardado.nombreLlamado || '';
      estado.idVentaEditando = guardado.idVentaEditando || null;
      estado.ventaEditando = guardado.ventaEditando || null;
      estado.idCliente = guardado.idCliente || null;
    }
  } catch {
    sessionStorage.removeItem(claveAlmacen());
  }
}

watch(() => [estado.items, estado.nombreLlamado, estado.idVentaEditando, estado.idCliente], () => {
  sessionStorage.setItem(claveAlmacen(), JSON.stringify({
    items: estado.items,
    nombreLlamado: estado.nombreLlamado,
    idVentaEditando: estado.idVentaEditando,
    ventaEditando: estado.ventaEditando,
    idCliente: estado.idCliente
  }));
}, { deep: true });

export function usePedidoGuiado() {
  return {
    estado,
    productosPorId,
    itemsDescritos,
    total,
    cantidadProductos,
    hayProblemas,
    productoArmado,
    pasos,
    pasoActual,
    armadoDescrito,
    reglaDe,
    estadoPaso,
    cargarCarta,
    iniciarProducto,
    irAPaso,
    siguiente,
    atras,
    elegirVariante,
    alternarOpcion,
    cambiarOpcion,
    alternarIngrediente,
    cambiarAdicion,
    confirmarArmado,
    cancelarArmado,
    editarItem,
    duplicarItem,
    quitarItem,
    cambiarCantidadItem,
    vaciarPedido,
    marcarProblemas,
    itemsParaServidor,
    cargarVentaParaEditar,
    restaurar,
    opcionesElegidas
  };
}
