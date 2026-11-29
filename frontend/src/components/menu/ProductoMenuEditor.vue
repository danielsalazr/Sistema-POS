<template>
  <v-dialog :model-value="modelValue" max-width="920" :fullscreen="$vuetify.display.smAndDown" scrollable persistent @update:model-value="emit('update:modelValue', $event)">
    <v-card class="editor">
      <v-toolbar color="surface" density="comfortable" class="editor__barra">
        <v-btn icon="mdi-close" aria-label="Cerrar" @click="emit('update:modelValue', false)" />
        <v-toolbar-title>{{ form.nombre || (idProductoMenu ? 'Producto' : 'Nuevo producto') }}</v-toolbar-title>
        <v-btn color="primary" variant="flat" size="large" class="mr-2" :loading="guardando" :disabled="cargando" @click="guardar">Guardar</v-btn>
      </v-toolbar>

      <v-card-text class="editor__cuerpo">
        <v-progress-linear v-if="cargando" indeterminate color="primary" class="mb-2" />
        <v-alert v-if="errores.length" type="error" density="compact" class="mb-3">
          <div v-for="mensaje in errores" :key="mensaje">{{ mensaje }}</div>
        </v-alert>

        <v-expansion-panels v-if="!cargando" v-model="seccion" variant="accordion">
          <!-- Datos -->
          <v-expansion-panel value="datos">
            <v-expansion-panel-title><v-icon icon="mdi-information-outline" class="mr-3" />Datos</v-expansion-panel-title>
            <v-expansion-panel-text>
              <v-text-field v-model="form.nombre" label="Nombre en el menú" placeholder="Fresas con crema" />
              <v-select v-model="form.idCategoriaMenu" :items="categoriasOfrecidas" item-title="nombre" item-value="idCategoriaMenu" label="Categoría" />
              <v-text-field v-model="form.descripcion" label="Descripción corta (opcional)" />
              <v-switch v-model="form.activo" color="primary" inset hide-details label="Activo (se ofrece en la toma de pedido)" />
            </v-expansion-panel-text>
          </v-expansion-panel>

          <!-- Tamanos -->
          <v-expansion-panel value="tamanos">
            <v-expansion-panel-title><v-icon icon="mdi-cup-outline" class="mr-3" />Tamaños ({{ form.variantes.length }})</v-expansion-panel-title>
            <v-expansion-panel-text>
              <div class="menu-ayuda mb-2">Cada tamaño se enlaza con su producto de Productos: de ahí toma el precio, la existencia y la línea. Si tiene un solo tamaño, el nombre corto puede quedar vacío.</div>
              <v-card v-for="(variante, indice) in form.variantes" :key="variante.clave" variant="outlined" class="mb-3 pa-3">
                <div class="d-flex flex-wrap ga-2 align-center">
                  <v-text-field v-model="variante.nombreCorto" label="Nombre corto" placeholder="16 oz" hide-details class="campo-corto" />
                  <v-spacer />
                  <v-btn icon="mdi-chevron-up" variant="text" :disabled="indice === 0" aria-label="Subir" @click="form.variantes = moverEnLista(form.variantes, indice, -1)" />
                  <v-btn icon="mdi-chevron-down" variant="text" :disabled="indice === form.variantes.length - 1" aria-label="Bajar" @click="form.variantes = moverEnLista(form.variantes, indice, 1)" />
                  <v-btn icon="mdi-delete-outline" variant="text" color="error" :disabled="form.variantes.length === 1" aria-label="Quitar tamaño" @click="quitarVariante(indice)" />
                </div>
                <v-autocomplete
                  v-model="variante.idProducto"
                  class="mt-3"
                  :items="productos"
                  item-title="descripcion"
                  item-value="idProducto"
                  label="Producto enlazado"
                  :error="!variante.idProducto"
                  :hint="variante.idProducto ? `${moneda(precioProducto(variante.idProducto))} · ${lineaProducto(variante.idProducto)}` : 'Sin enlazar: el producto no se ofrecerá hasta enlazarlo'"
                  persistent-hint
                  clearable
                >
                  <template #item="{ props: itemProps, item }">
                    <v-list-item v-bind="itemProps" :subtitle="`${moneda(item.raw.precioVenta)} · ${item.raw.lineaProducto || 'Sin línea'}`" />
                  </template>
                </v-autocomplete>
              </v-card>
              <v-btn prepend-icon="mdi-plus" variant="tonal" size="large" @click="agregarVariante">Tamaño</v-btn>
            </v-expansion-panel-text>
          </v-expansion-panel>

          <!-- Opciones a elegir -->
          <v-expansion-panel value="seleccion">
            <v-expansion-panel-title><v-icon icon="mdi-format-list-checks" class="mr-3" />Opciones a elegir ({{ gruposSeleccion.length }})</v-expansion-panel-title>
            <v-expansion-panel-text>
              <div class="menu-ayuda mb-2">Lo que el cliente elige sin costo: toppings, salsas… "Incluye" es cuántas puede elegir. Si pide más, se agrega como adición.</div>
              <v-card v-for="(grupo, indice) in gruposSeleccion" :key="grupo.idGrupoOpciones" variant="outlined" class="mb-3 pa-3">
                <div class="d-flex align-center flex-wrap ga-1">
                  <div class="font-weight-bold flex-grow-1">{{ grupo.nombre }}</div>
                  <v-btn icon="mdi-chevron-up" variant="text" :disabled="indice === 0" aria-label="Subir" @click="moverGrupo(grupo, -1)" />
                  <v-btn icon="mdi-chevron-down" variant="text" :disabled="indice === gruposSeleccion.length - 1" aria-label="Bajar" @click="moverGrupo(grupo, 1)" />
                  <v-btn icon="mdi-delete-outline" variant="text" color="error" aria-label="Quitar grupo" @click="quitarGrupo(grupo.idGrupoOpciones)" />
                </div>
                <div class="chips-opciones mb-2">
                  <v-chip v-for="opcion in opcionesDeGrupo(grupo.idGrupoOpciones)" :key="opcion.idOpcion" size="small" variant="tonal">{{ opcion.nombre }}</v-chip>
                </div>
                <div class="d-flex flex-wrap ga-4">
                  <Contador v-model="grupo.incluidas" etiqueta="Incluye" :min="1" />
                  <Contador v-model="grupo.minimo" etiqueta="Mínimo" :min="0" :max="grupo.incluidas" />
                </div>
                <div class="menu-ayuda mt-1">Máximo {{ grupo.incluidas }}</div>
                <v-switch v-model="grupo.permiteRepetir" color="primary" density="compact" hide-details label="Permitir repetir la misma opción" />
                <v-switch v-if="form.variantes.length > 1" v-model="grupo.porTamano" color="primary" density="compact" hide-details label="Distinto por tamaño" />
                <div v-if="grupo.porTamano && form.variantes.length > 1" class="por-tamano">
                  <template v-for="variante in form.variantes" :key="variante.clave">
                    <div v-if="grupo.reglas[variante.clave]" class="por-tamano__fila">
                      <div class="por-tamano__nombre">{{ variante.nombreCorto || 'Tamaño' }}</div>
                      <Contador v-model="grupo.reglas[variante.clave].incluidas" etiqueta="Incluye" :min="1" />
                      <Contador v-model="grupo.reglas[variante.clave].minimo" etiqueta="Mínimo" :min="0" :max="grupo.reglas[variante.clave].incluidas" />
                    </div>
                  </template>
                </div>
              </v-card>
              <v-menu>
                <template #activator="{ props: menuProps }">
                  <v-btn v-bind="menuProps" prepend-icon="mdi-plus" variant="tonal" size="large" :disabled="!gruposSeleccionDisponibles.length">Agregar grupo</v-btn>
                </template>
                <v-list density="comfortable">
                  <v-list-item v-for="grupo in gruposSeleccionDisponibles" :key="grupo.idGrupoOpciones" :title="grupo.nombre" :subtitle="`${grupo.opciones.length} opciones`" @click="agregarGrupo(grupo)" />
                </v-list>
              </v-menu>
              <div v-if="!catalogoGrupos.some((g) => g.tipo === 'SELECCION')" class="menu-ayuda mt-2">Crea los grupos en la pestaña Grupos.</div>
            </v-expansion-panel-text>
          </v-expansion-panel>

          <!-- Receta base -->
          <v-expansion-panel value="receta">
            <v-expansion-panel-title><v-icon icon="mdi-chef-hat" class="mr-3" />Receta base ({{ form.receta.length }})</v-expansion-panel-title>
            <v-expansion-panel-text>
              <div class="menu-ayuda mb-2">Ingredientes que trae el producto. Marca cuáles puede quitar el cliente ("sin cebolla"). Quitar no cambia el precio.</div>
              <div v-for="(ingrediente, indice) in form.receta" :key="ingrediente.idOpcion" class="ingrediente">
                <div class="ingrediente__nombre">{{ ingrediente.nombre }}</div>
                <div class="ingrediente__controles">
                  <v-switch v-model="ingrediente.removible" color="primary" density="compact" hide-details :label="ingrediente.removible ? 'Se puede quitar' : 'Fijo'" class="flex-grow-0 mr-auto" />
                  <v-btn icon="mdi-chevron-up" variant="text" :disabled="indice === 0" aria-label="Subir" @click="form.receta = moverEnLista(form.receta, indice, -1)" />
                  <v-btn icon="mdi-chevron-down" variant="text" :disabled="indice === form.receta.length - 1" aria-label="Bajar" @click="form.receta = moverEnLista(form.receta, indice, 1)" />
                  <v-btn icon="mdi-delete-outline" variant="text" color="error" aria-label="Quitar ingrediente" @click="form.receta.splice(indice, 1)" />
                </div>
              </div>
              <v-autocomplete
                v-model="ingredienteNuevo"
                v-model:search="busquedaIngrediente"
                v-model:menu="menuIngredientes"
                :items="ingredientesDisponibles"
                item-title="nombre"
                item-value="idOpcion"
                label="+ Agregar ingrediente"
                prepend-inner-icon="mdi-plus"
                hide-details
                @update:model-value="agregarIngrediente"
              >
                <template #item="{ props: itemProps, item }">
                  <v-list-item v-bind="itemProps" :subtitle="tituloTipo(item.raw.tipo)" />
                </template>
              </v-autocomplete>
            </v-expansion-panel-text>
          </v-expansion-panel>

          <!-- Adiciones -->
          <v-expansion-panel value="adiciones">
            <v-expansion-panel-title><v-icon icon="mdi-cash-plus" class="mr-3" />Adiciones ({{ nombresAdiciones || 'ninguna' }})</v-expansion-panel-title>
            <v-expansion-panel-text>
              <div class="menu-ayuda mb-2">Grupos de extras que se cobran aparte en este producto.</div>
              <v-checkbox
                v-for="grupo in catalogoGrupos.filter((g) => g.tipo === 'ADICIONES' && (g.activo || tieneGrupo(g.idGrupoOpciones)))"
                :key="grupo.idGrupoOpciones"
                :model-value="tieneGrupo(grupo.idGrupoOpciones)"
                :label="`${grupo.nombre} (${grupo.opciones.map((opcion) => opcion.nombre).join(', ') || 'sin opciones'})`"
                color="primary"
                hide-details
                class="fila-tactil"
                @update:model-value="(marcado) => (marcado ? agregarGrupo(grupo) : quitarGrupo(grupo.idGrupoOpciones))"
              />
              <div v-if="!catalogoGrupos.some((g) => g.tipo === 'ADICIONES')" class="menu-ayuda">Crea los grupos de adiciones en la pestaña Grupos.</div>
            </v-expansion-panel-text>
          </v-expansion-panel>

          <!-- Vista previa -->
          <v-expansion-panel value="vista">
            <v-expansion-panel-title><v-icon icon="mdi-eye-outline" class="mr-3" />Vista previa</v-expansion-panel-title>
            <v-expansion-panel-text>
              <v-alert v-if="!idActual" type="info" variant="tonal" density="compact">Guarda el producto para ver sus pasos.</v-alert>
              <template v-else>
                <v-alert v-if="cambiado" type="warning" variant="tonal" density="compact" class="mb-2">La vista previa muestra lo último guardado.</v-alert>
                <VistaPreviaPasos :id-producto-menu="idActual" :version="versionGuardada" />
              </template>
            </v-expansion-panel-text>
          </v-expansion-panel>
        </v-expansion-panels>
      </v-card-text>
    </v-card>
  </v-dialog>
</template>

<script setup>
import { computed, nextTick, reactive, ref, watch } from 'vue';
import { api } from '../../api.js';
import Contador from './Contador.vue';
import VistaPreviaPasos from './VistaPreviaPasos.vue';
import { moneda, mover as moverEnLista, tituloTipo } from './menu.js';

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  idProductoMenu: { type: Number, default: null },
  idCategoriaMenu: { type: Number, default: null }
});
const emit = defineEmits(['update:modelValue', 'guardado']);

const cargando = ref(false);
const guardando = ref(false);
const errores = ref([]);
const seccion = ref('datos');
const categorias = ref([]);
const productos = ref([]);
const catalogoGrupos = ref([]);
const opciones = ref([]);
const ingredienteNuevo = ref(null);
const busquedaIngrediente = ref('');
const menuIngredientes = ref(false);
const idActual = ref(null);
const versionGuardada = ref(0);
const instantanea = ref('');
const variantesOriginales = ref(new Map());
let contadorClaves = 0;

const form = reactive(vacio());

function vacio() {
  return { nombre: '', idCategoriaMenu: null, descripcion: '', activo: true, variantes: [], grupos: [], receta: [] };
}

function nuevaVariante(datos = {}) {
  contadorClaves += 1;
  return { clave: datos.idVariante ? `v${datos.idVariante}` : `n${contadorClaves}`, idVariante: null, nombreCorto: '', idProducto: null, agotado: 0, ...datos };
}

const categoriasOfrecidas = computed(() => categorias.value.filter((categoria) => categoria.activa || categoria.idCategoriaMenu === form.idCategoriaMenu));
const gruposSeleccion = computed(() => form.grupos.filter((grupo) => grupo.tipo === 'SELECCION'));
const gruposSeleccionDisponibles = computed(() => catalogoGrupos.value.filter((grupo) => grupo.tipo === 'SELECCION' && grupo.activo && !tieneGrupo(grupo.idGrupoOpciones)));
const nombresAdiciones = computed(() => form.grupos.filter((grupo) => grupo.tipo === 'ADICIONES').map((grupo) => grupo.nombre).join(', '));
const ingredientesDisponibles = computed(() => {
  const ya = new Set(form.receta.map((ingrediente) => ingrediente.idOpcion));
  return opciones.value.filter((opcion) => opcion.tipo !== 'ADICION' && !ya.has(opcion.idOpcion))
    .sort((a, b) => (a.tipo === 'INGREDIENTE' ? 0 : 1) - (b.tipo === 'INGREDIENTE' ? 0 : 1) || a.nombre.localeCompare(b.nombre));
});
const cambiado = computed(() => instantanea.value !== JSON.stringify(form));

function tieneGrupo(idGrupoOpciones) {
  return form.grupos.some((grupo) => grupo.idGrupoOpciones === idGrupoOpciones);
}

function opcionesDeGrupo(idGrupoOpciones) {
  return catalogoGrupos.value.find((grupo) => grupo.idGrupoOpciones === idGrupoOpciones)?.opciones || [];
}

function precioProducto(idProducto) {
  return productos.value.find((producto) => producto.idProducto === idProducto)?.precioVenta;
}

function lineaProducto(idProducto) {
  return productos.value.find((producto) => producto.idProducto === idProducto)?.lineaProducto || 'Sin línea';
}

// Cada grupo "distinto por tamano" tiene una regla por tamano; las que faltan nacen con la regla general.
watch(
  () => [form.variantes.map((variante) => variante.clave).join(','), form.grupos.map((grupo) => `${grupo.idGrupoOpciones}:${grupo.porTamano}`).join(',')],
  () => {
    for (const grupo of form.grupos) {
      if (grupo.tipo !== 'SELECCION' || !grupo.porTamano) continue;
      for (const variante of form.variantes) {
        if (!grupo.reglas[variante.clave]) grupo.reglas[variante.clave] = { incluidas: grupo.incluidas, minimo: Math.min(grupo.minimo, grupo.incluidas) };
      }
    }
  }
);

// Si se bajan las incluidas por debajo del minimo, el minimo baja con ellas.
watch(() => form.grupos, (grupos) => {
  for (const grupo of grupos) {
    if (grupo.minimo > grupo.incluidas) grupo.minimo = grupo.incluidas;
    for (const valor of Object.values(grupo.reglas || {})) {
      if (valor.minimo > valor.incluidas) valor.minimo = valor.incluidas;
    }
  }
}, { deep: true });

async function cargar() {
  cargando.value = true;
  errores.value = [];
  seccion.value = props.idProductoMenu ? 'tamanos' : 'datos';
  try {
    const [cats, prods, grps, opcs, actual] = await Promise.all([
      api.get('/menu/categorias?incluirInactivas=1'),
      api.get('/productos'),
      api.get('/menu/grupos?incluirInactivas=1'),
      api.get('/menu/opciones?incluirInactivas=1'),
      props.idProductoMenu ? api.get(`/menu/productos/${props.idProductoMenu}`) : Promise.resolve(null)
    ]);
    categorias.value = cats;
    productos.value = prods;
    catalogoGrupos.value = grps;
    opciones.value = opcs.filter((opcion) => opcion.activo);
    aplicarArbol(actual);
  } catch (err) {
    errores.value = [err.message];
  } finally {
    cargando.value = false;
  }
}

function aplicarArbol(actual) {
  idActual.value = actual?.idProductoMenu ?? null;
  if (!actual) {
    Object.assign(form, vacio(), {
      idCategoriaMenu: props.idCategoriaMenu || categorias.value.find((categoria) => categoria.activa)?.idCategoriaMenu || null,
      variantes: [nuevaVariante()]
    });
    variantesOriginales.value = new Map();
  } else {
    const variantes = actual.variantes.map((variante) => nuevaVariante({
      idVariante: variante.idVariante, nombreCorto: variante.nombreCorto, idProducto: variante.idProducto, agotado: variante.agotado
    }));
    variantesOriginales.value = new Map(actual.variantes.map((variante) => [variante.idVariante, variante]));
    Object.assign(form, {
      nombre: actual.nombre,
      idCategoriaMenu: actual.idCategoriaMenu,
      descripcion: actual.descripcion,
      activo: Boolean(actual.activo),
      variantes,
      grupos: actual.grupos.map((grupo) => {
        const reglas = {};
        for (const excepcion of grupo.excepciones) reglas[`v${excepcion.idVariante}`] = { incluidas: excepcion.incluidas, minimo: excepcion.minimo };
        return {
          idGrupoOpciones: grupo.idGrupoOpciones,
          nombre: grupo.nombre,
          tipo: grupo.tipo,
          incluidas: grupo.tipo === 'SELECCION' ? grupo.incluidas : 0,
          minimo: grupo.minimo,
          permiteRepetir: Boolean(grupo.permiteRepetir),
          porTamano: grupo.excepciones.length > 0,
          reglas
        };
      }),
      receta: actual.receta.map((ingrediente) => ({ idOpcion: ingrediente.idOpcion, nombre: ingrediente.nombre, removible: Boolean(ingrediente.removible) }))
    });
  }
  // La foto se toma despues de que los observadores completen las reglas por tamano.
  nextTick(() => { instantanea.value = JSON.stringify(form); });
}

function agregarVariante() {
  form.variantes.push(nuevaVariante());
}

function quitarVariante(indice) {
  const [quitada] = form.variantes.splice(indice, 1);
  for (const grupo of form.grupos) delete grupo.reglas?.[quitada.clave];
}

function agregarGrupo(grupo) {
  if (tieneGrupo(grupo.idGrupoOpciones)) return;
  form.grupos.push({
    idGrupoOpciones: grupo.idGrupoOpciones,
    nombre: grupo.nombre,
    tipo: grupo.tipo,
    incluidas: grupo.tipo === 'SELECCION' ? 1 : 0,
    minimo: grupo.tipo === 'SELECCION' ? 1 : 0,
    permiteRepetir: false,
    porTamano: false,
    reglas: {}
  });
}

function quitarGrupo(idGrupoOpciones) {
  form.grupos = form.grupos.filter((grupo) => grupo.idGrupoOpciones !== idGrupoOpciones);
}

function moverGrupo(grupo, direccion) {
  const seleccion = gruposSeleccion.value;
  const indice = seleccion.indexOf(grupo);
  const reordenados = moverEnLista(seleccion, indice, direccion);
  form.grupos = [...reordenados, ...form.grupos.filter((item) => item.tipo !== 'SELECCION')];
}

function agregarIngrediente(idOpcion) {
  const opcion = opciones.value.find((item) => item.idOpcion === idOpcion);
  if (!opcion) return;
  form.receta.push({ idOpcion: opcion.idOpcion, nombre: opcion.nombre, removible: true });
  menuIngredientes.value = false;
  nextTick(() => {
    ingredienteNuevo.value = null;
    busquedaIngrediente.value = '';
  });
}

// Mismas reglas que el backend (design 004 §6.1), para avisar antes de guardar.
function validar() {
  const mensajes = [];
  if (!form.nombre.trim()) mensajes.push('Escribe el nombre del producto.');
  if (!form.idCategoriaMenu) mensajes.push('Elige la categoría.');
  if (!form.variantes.length) mensajes.push('Agrega al menos un tamaño.');
  const nombres = new Set();
  const enlazados = new Set();
  form.variantes.forEach((variante, indice) => {
    const nombre = variante.nombreCorto.trim().toLowerCase();
    if (form.variantes.length > 1 && !nombre) mensajes.push(`Ponle nombre al tamaño ${indice + 1}.`);
    if (nombre && nombres.has(nombre)) mensajes.push(`El tamaño "${variante.nombreCorto}" está repetido.`);
    nombres.add(nombre);
    const original = variante.idVariante ? variantesOriginales.value.get(variante.idVariante) : null;
    if (!variante.idProducto && !(original && original.idProducto === null)) mensajes.push(`Elige el producto del tamaño ${variante.nombreCorto || indice + 1}.`);
    if (variante.idProducto && enlazados.has(variante.idProducto)) mensajes.push('Un mismo producto está enlazado a dos tamaños.');
    if (variante.idProducto) enlazados.add(variante.idProducto);
  });
  for (const grupo of gruposSeleccion.value) {
    if (grupo.minimo > grupo.incluidas) mensajes.push(`En "${grupo.nombre}" el mínimo no puede ser mayor que lo incluido.`);
  }
  return mensajes;
}

function cuerpo() {
  const indicePorClave = new Map(form.variantes.map((variante, indice) => [variante.clave, indice]));
  const ordenados = [...gruposSeleccion.value, ...form.grupos.filter((grupo) => grupo.tipo !== 'SELECCION')];
  return {
    nombre: form.nombre.trim(),
    idCategoriaMenu: form.idCategoriaMenu,
    descripcion: form.descripcion,
    activo: form.activo,
    variantes: form.variantes.map((variante) => ({
      ...(variante.idVariante ? { idVariante: variante.idVariante } : {}),
      nombreCorto: variante.nombreCorto.trim(),
      idProducto: variante.idProducto,
      agotado: variante.agotado
    })),
    grupos: ordenados.map((grupo) => ({
      idGrupoOpciones: grupo.idGrupoOpciones,
      incluidas: grupo.incluidas,
      minimo: grupo.minimo,
      permiteRepetir: grupo.permiteRepetir,
      excepciones: grupo.tipo === 'SELECCION' && grupo.porTamano && form.variantes.length > 1
        ? Object.entries(grupo.reglas)
          .filter(([clave]) => indicePorClave.has(clave))
          .map(([clave, valor]) => {
            const variante = form.variantes[indicePorClave.get(clave)];
            return { ...(variante.idVariante ? { idVariante: variante.idVariante } : { indiceVariante: indicePorClave.get(clave) }), ...valor };
          })
        : []
    })),
    receta: form.receta.map((ingrediente) => ({ idOpcion: ingrediente.idOpcion, removible: ingrediente.removible }))
  };
}

async function guardar() {
  errores.value = validar();
  if (errores.value.length) return;
  guardando.value = true;
  try {
    const guardado = idActual.value
      ? await api.put(`/menu/productos/${idActual.value}`, cuerpo())
      : await api.post('/menu/productos', cuerpo());
    aplicarArbol(guardado);
    versionGuardada.value += 1;
    emit('guardado', guardado);
  } catch (err) {
    errores.value = [err.message];
  } finally {
    guardando.value = false;
  }
}

watch(() => props.modelValue, (abierto) => {
  if (abierto) cargar();
}, { immediate: true });
</script>

<style scoped>
.editor__barra {
  border-bottom: 1px solid #e4e7ec;
}

.editor__cuerpo {
  padding-top: 16px;
}

.campo-corto {
  max-width: 220px;
  min-width: 140px;
}

.por-tamano {
  margin-top: 8px;
  display: grid;
  gap: 8px;
}

.por-tamano__fila {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;
  padding: 8px;
  border-radius: 8px;
  background: #f9fafb;
}

.ingrediente {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 12px;
  padding: 6px 0;
  border-bottom: 1px solid #f2f4f7;
}

.ingrediente__nombre {
  flex: 1 1 140px;
  font-weight: 600;
  overflow-wrap: anywhere;
}

.ingrediente__controles {
  display: flex;
  align-items: center;
  flex: 1 1 260px;
  min-width: 0;
}

.por-tamano__nombre {
  min-width: 64px;
  font-weight: 600;
}
</style>
