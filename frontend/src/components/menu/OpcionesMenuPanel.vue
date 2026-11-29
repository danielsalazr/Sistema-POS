<template>
  <div>
    <div class="menu-toolbar">
      <v-btn color="primary" size="large" prepend-icon="mdi-plus" @click="abrir()">Nueva opción</v-btn>
      <v-spacer />
      <v-switch v-model="verInactivas" label="Ver inactivas" color="primary" density="compact" hide-details @update:model-value="cargar" />
    </div>

    <v-text-field v-model="busqueda" class="mb-2" label="Buscar" prepend-inner-icon="mdi-magnify" hide-details clearable />
    <v-chip-group v-model="filtroTipo" color="primary" column>
      <v-chip value="TODAS" filter variant="outlined" size="large">Todas</v-chip>
      <v-chip v-for="tipo in TIPOS_OPCION" :key="tipo.valor" :value="tipo.valor" filter variant="outlined" size="large">{{ tipo.plural }}</v-chip>
    </v-chip-group>

    <v-alert v-if="error" class="my-3" type="error" density="compact" closable @click:close="error = ''">{{ error }}</v-alert>
    <v-progress-linear v-if="cargando" indeterminate color="primary" class="my-2" />

    <v-row dense class="mt-1">
      <v-col v-for="opcion in filtradas" :key="opcion.idOpcion" cols="12" sm="6" lg="4">
        <v-card class="menu-card" variant="flat" border :class="{ 'menu-card--inactivo': !opcion.activo }">
          <div class="menu-card__cuerpo">
            <v-icon :icon="iconoTipo(opcion.tipo)" class="ml-1" />
            <div class="menu-card__texto">
              <div class="menu-card__nombre">{{ opcion.nombre }}</div>
              <div class="menu-card__detalle">
                <span>{{ tituloTipo(opcion.tipo) }}</span>
                <v-chip size="x-small" :color="colorSabor(opcion.sabor)" variant="tonal">{{ tituloSabor(opcion.sabor) }}</v-chip>
                <span v-if="opcion.idProducto">{{ opcion.tipo === 'ADICION' ? '' : 'Como adición ' }}{{ moneda(opcion.precio) }}</span>
                <v-chip v-if="opcion.agotado" size="x-small" color="error" variant="tonal">Agotado</v-chip>
                <v-chip v-if="!opcion.activo" size="x-small" variant="tonal">Inactiva</v-chip>
              </div>
            </div>
            <v-menu location="bottom end">
              <template #activator="{ props: menuProps }">
                <v-btn v-bind="menuProps" icon="mdi-dots-vertical" variant="text" :aria-label="`Acciones de ${opcion.nombre}`" />
              </template>
              <v-list density="comfortable" min-width="220">
                <v-list-item prepend-icon="mdi-pencil" title="Editar" @click="abrir(opcion)" />
                <v-list-item
                  :prepend-icon="opcion.activo ? 'mdi-eye-off' : 'mdi-eye'"
                  :title="opcion.activo ? 'Desactivar' : 'Activar'"
                  @click="cambiar(opcion, { activo: !opcion.activo })"
                />
                <v-list-item prepend-icon="mdi-delete" title="Eliminar" base-color="error" @click="pedirEliminar(opcion)" />
              </v-list>
            </v-menu>
          </div>
        </v-card>
      </v-col>
    </v-row>

    <div v-if="!cargando && !filtradas.length" class="menu-vacio">
      {{ opciones.length ? 'No hay opciones con ese filtro.' : 'Aún no hay opciones. Crea los toppings, salsas, ingredientes y adiciones una sola vez y luego úsalos en todos los productos.' }}
    </div>

    <v-dialog v-model="dialogo" max-width="620" :fullscreen="$vuetify.display.xs" scrollable>
      <v-card>
        <v-card-title>{{ form.idOpcion ? 'Editar opción' : 'Nueva opción' }}</v-card-title>
        <v-card-text>
          <v-alert v-if="errorForm" class="mb-3" type="error" density="compact">{{ errorForm }}</v-alert>
          <v-text-field v-model="form.nombre" label="Nombre" />

          <div class="menu-etiqueta">Tipo</div>
          <v-btn-toggle v-model="form.tipo" mandatory color="primary" variant="outlined" divided class="toggle-grande mb-4">
            <v-btn v-for="tipo in TIPOS_OPCION" :key="tipo.valor" :value="tipo.valor" :prepend-icon="tipo.icono">{{ tipo.titulo }}</v-btn>
          </v-btn-toggle>

          <div class="menu-etiqueta">Dulce o salada</div>
          <v-btn-toggle v-model="form.sabor" mandatory color="primary" variant="outlined" divided class="toggle-grande mb-4">
            <v-btn v-for="sabor in SABORES" :key="sabor.valor" :value="sabor.valor">{{ sabor.titulo }}</v-btn>
          </v-btn-toggle>

          <v-switch
            v-model="form.esAdicion"
            :disabled="form.tipo === 'ADICION'"
            color="primary"
            inset
            label="Se puede pedir como adición (se cobra aparte)"
            :hint="form.tipo === 'ADICION' ? 'Las adiciones siempre se cobran.' : 'Por ejemplo, un topping incluido en el vaso que el cliente pide de más.'"
            persistent-hint
          />

          <template v-if="form.esAdicion || form.tipo === 'ADICION'">
            <v-autocomplete
              v-model="form.idProducto"
              class="mt-4"
              :items="productosOfrecidos"
              item-title="descripcion"
              item-value="idProducto"
              label="Producto con el que se cobra"
              hint="De este producto se toma el precio, y su venta cuenta en su línea."
              persistent-hint
            >
              <template #item="{ props: itemProps, item }">
                <v-list-item v-bind="itemProps" :subtitle="`${moneda(item.raw.precioVenta)} · ${item.raw.lineaProducto || 'Sin línea'}`" />
              </template>
            </v-autocomplete>
            <v-switch v-model="verTodasLasLineas" class="mt-1" color="primary" density="compact" hide-details label="Ver productos de todas las líneas" />
            <div v-if="productoElegido" class="menu-ayuda">Precio como adición: <strong>{{ moneda(productoElegido.precioVenta) }}</strong></div>
          </template>
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn size="large" variant="text" @click="dialogo = false">Cancelar</v-btn>
          <v-btn size="large" color="primary" :loading="guardando" :disabled="!puedeGuardar" @click="guardar">Guardar</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <ConfirmarEliminar
      v-model="dialogoEliminar"
      :nombre="seleccionada?.nombre"
      :en-uso="enUso"
      :puede-desactivar="Boolean(seleccionada?.activo)"
      :cargando="guardando"
      @eliminar="eliminar"
      @desactivar="desactivarSeleccionada"
    />
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { api } from '../../api.js';
import ConfirmarEliminar from './ConfirmarEliminar.vue';
import {
  SABORES, TIPOS_OPCION, colorSabor, esLineaDeAdiciones, moneda, tituloSabor, tituloTipo
} from './menu.js';

const emit = defineEmits(['cambio']);
const opciones = ref([]);
const productos = ref([]);
const verInactivas = ref(false);
const filtroTipo = ref('TODAS');
const busqueda = ref('');
const cargando = ref(false);
const guardando = ref(false);
const error = ref('');
const errorForm = ref('');
const dialogo = ref(false);
const dialogoEliminar = ref(false);
const seleccionada = ref(null);
const enUso = ref('');
const verTodasLasLineas = ref(false);
const form = reactive(vacio());

function vacio() {
  return { idOpcion: null, nombre: '', tipo: 'TOPPING', sabor: 'DULCE', esAdicion: false, idProducto: null };
}

const filtradas = computed(() => {
  const texto = (busqueda.value || '').trim().toLowerCase();
  return opciones.value.filter((opcion) => (filtroTipo.value === 'TODAS' || !filtroTipo.value || opcion.tipo === filtroTipo.value)
    && (!texto || opcion.nombre.toLowerCase().includes(texto)));
});

const productosOfrecidos = computed(() => {
  if (verTodasLasLineas.value) return productos.value;
  const deAdiciones = productos.value.filter((producto) => esLineaDeAdiciones(producto.lineaProducto) || producto.idProducto === form.idProducto);
  return deAdiciones.length ? deAdiciones : productos.value;
});
const productoElegido = computed(() => productos.value.find((producto) => producto.idProducto === form.idProducto));
const puedeGuardar = computed(() => form.nombre.trim() && (!(form.esAdicion || form.tipo === 'ADICION') || form.idProducto));

watch(() => form.tipo, (tipo) => {
  if (tipo === 'ADICION') form.esAdicion = true;
});

function iconoTipo(valor) {
  return TIPOS_OPCION.find((tipo) => tipo.valor === valor)?.icono || 'mdi-circle-small';
}

async function cargar() {
  cargando.value = true;
  try {
    opciones.value = await api.get(`/menu/opciones${verInactivas.value ? '?incluirInactivas=1' : ''}`);
    error.value = '';
  } catch (err) {
    error.value = err.message;
  } finally {
    cargando.value = false;
  }
}

async function cargarProductos() {
  try {
    productos.value = await api.get('/productos');
  } catch {
    productos.value = [];
  }
}

function abrir(opcion = null) {
  Object.assign(form, opcion
    ? { idOpcion: opcion.idOpcion, nombre: opcion.nombre, tipo: opcion.tipo, sabor: opcion.sabor, esAdicion: Boolean(opcion.idProducto), idProducto: opcion.idProducto }
    : { ...vacio(), tipo: ['TODAS', undefined, null].includes(filtroTipo.value) ? 'TOPPING' : filtroTipo.value });
  if (form.tipo === 'ADICION') form.esAdicion = true;
  verTodasLasLineas.value = false;
  errorForm.value = '';
  dialogo.value = true;
}

async function guardar() {
  guardando.value = true;
  errorForm.value = '';
  try {
    const cuerpo = {
      nombre: form.nombre,
      tipo: form.tipo,
      sabor: form.sabor,
      idProducto: form.esAdicion || form.tipo === 'ADICION' ? form.idProducto : null
    };
    if (form.idOpcion) await api.put(`/menu/opciones/${form.idOpcion}`, cuerpo);
    else await api.post('/menu/opciones', cuerpo);
    dialogo.value = false;
    await cargar();
    emit('cambio');
  } catch (err) {
    errorForm.value = err.message;
  } finally {
    guardando.value = false;
  }
}

async function cambiar(opcion, cambios) {
  try {
    await api.put(`/menu/opciones/${opcion.idOpcion}`, cambios);
    await cargar();
    emit('cambio');
  } catch (err) {
    error.value = err.message;
  }
}

function pedirEliminar(opcion) {
  seleccionada.value = opcion;
  enUso.value = '';
  dialogoEliminar.value = true;
}

async function eliminar() {
  guardando.value = true;
  try {
    await api.delete(`/menu/opciones/${seleccionada.value.idOpcion}`);
    dialogoEliminar.value = false;
    await cargar();
    emit('cambio');
  } catch (err) {
    if (err.code === 'EN_USO') enUso.value = `${err.cantidadGrupos} grupos, ${err.cantidadRecetas} recetas`;
    else {
      dialogoEliminar.value = false;
      error.value = err.message;
    }
  } finally {
    guardando.value = false;
  }
}

async function desactivarSeleccionada() {
  dialogoEliminar.value = false;
  await cambiar(seleccionada.value, { activo: false });
}

defineExpose({ cargar });
onMounted(() => Promise.all([cargar(), cargarProductos()]));
</script>
