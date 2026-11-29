<template>
  <div>
    <div class="menu-toolbar">
      <v-btn color="primary" size="large" prepend-icon="mdi-plus" @click="abrirNuevo">Nuevo grupo</v-btn>
      <v-spacer />
      <v-switch v-model="verInactivos" label="Ver inactivos" color="primary" density="compact" hide-details @update:model-value="cargar" />
    </div>

    <v-alert v-if="error" class="mb-3" type="error" density="compact" closable @click:close="error = ''">{{ error }}</v-alert>
    <v-progress-linear v-if="cargando" indeterminate color="primary" class="mb-2" />

    <v-row dense>
      <v-col v-for="grupo in grupos" :key="grupo.idGrupoOpciones" cols="12" md="6">
        <v-card class="menu-card" variant="flat" border :class="{ 'menu-card--inactivo': !grupo.activo }">
          <div class="menu-card__cuerpo">
            <v-icon :icon="grupo.tipo === 'ADICIONES' ? 'mdi-cash-plus' : 'mdi-format-list-checks'" class="ml-1" />
            <div class="menu-card__texto">
              <div class="menu-card__nombre">{{ grupo.nombre }}</div>
              <div class="menu-card__detalle">
                <span>{{ tituloGrupo(grupo.tipo) }}</span>
                <span>{{ grupo.cantidadProductos }} productos</span>
                <v-chip v-if="!grupo.activo" size="x-small" variant="tonal">Inactivo</v-chip>
              </div>
              <div class="chips-opciones">
                <v-chip v-for="opcion in grupo.opciones" :key="opcion.idOpcion" size="small" variant="tonal" :color="opcion.agotado ? 'error' : undefined">
                  {{ opcion.nombre }}<span v-if="grupo.tipo === 'ADICIONES'" class="ml-1">{{ moneda(opcion.precio) }}</span>
                </v-chip>
                <span v-if="!grupo.opciones.length" class="menu-ayuda">Sin opciones todavía</span>
              </div>
            </div>
            <v-menu location="bottom end">
              <template #activator="{ props: menuProps }">
                <v-btn v-bind="menuProps" icon="mdi-dots-vertical" variant="text" :aria-label="`Acciones de ${grupo.nombre}`" />
              </template>
              <v-list density="comfortable" min-width="220">
                <v-list-item prepend-icon="mdi-playlist-edit" title="Elegir opciones" @click="abrirOpciones(grupo)" />
                <v-list-item prepend-icon="mdi-pencil" title="Renombrar" @click="abrirRenombrar(grupo)" />
                <v-list-item
                  :prepend-icon="grupo.activo ? 'mdi-eye-off' : 'mdi-eye'"
                  :title="grupo.activo ? 'Desactivar' : 'Activar'"
                  @click="cambiar(grupo, { activo: !grupo.activo })"
                />
                <v-list-item prepend-icon="mdi-delete" title="Eliminar" base-color="error" @click="pedirEliminar(grupo)" />
              </v-list>
            </v-menu>
          </div>
        </v-card>
      </v-col>
    </v-row>

    <div v-if="!cargando && !grupos.length" class="menu-vacio">
      Aún no hay grupos. Crea por ejemplo "Toppings estándar", "Toppings premium" y "Salsas" (opciones a elegir), y "Adiciones dulces" y "Adiciones saladas" (adiciones).
    </div>

    <v-dialog v-model="dialogoNombre" max-width="560" :fullscreen="$vuetify.display.xs">
      <v-card>
        <v-card-title>{{ form.idGrupoOpciones ? 'Renombrar grupo' : 'Nuevo grupo' }}</v-card-title>
        <v-card-text>
          <v-alert v-if="errorForm" class="mb-3" type="error" density="compact">{{ errorForm }}</v-alert>
          <v-text-field v-model="form.nombre" label="Nombre" />
          <template v-if="!form.idGrupoOpciones">
            <div class="menu-etiqueta">Clase de grupo</div>
            <v-radio-group v-model="form.tipo" hide-details>
              <v-radio v-for="tipo in TIPOS_GRUPO" :key="tipo.valor" :value="tipo.valor" class="radio-grande">
                <template #label>
                  <div><div class="font-weight-medium">{{ tipo.titulo }}</div><div class="menu-ayuda">{{ tipo.detalle }}</div></div>
                </template>
              </v-radio>
            </v-radio-group>
          </template>
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn size="large" variant="text" @click="dialogoNombre = false">Cancelar</v-btn>
          <v-btn size="large" color="primary" :loading="guardando" :disabled="!form.nombre.trim()" @click="guardarNombre">Guardar</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <v-dialog v-model="dialogoOpciones" max-width="640" :fullscreen="$vuetify.display.smAndDown" scrollable>
      <v-card>
        <v-card-title class="d-flex align-center">
          <span class="flex-grow-1">{{ grupoEditado?.nombre }}</span>
          <v-btn icon="mdi-close" variant="text" aria-label="Cerrar" @click="dialogoOpciones = false" />
        </v-card-title>
        <v-card-text>
          <v-alert v-if="errorForm" class="mb-3" type="error" density="compact">{{ errorForm }}</v-alert>
          <div class="menu-ayuda mb-2">
            {{ grupoEditado?.tipo === 'ADICIONES'
              ? 'Solo aparecen las opciones que tienen producto para cobrarse (adiciones, y toppings o salsas marcados como adición).'
              : 'Aparecen toppings, salsas e ingredientes. Las adiciones puras van en grupos de adiciones.' }}
          </div>

          <div class="menu-etiqueta">En el grupo, en este orden</div>
          <v-list density="comfortable" class="mb-3">
            <v-list-item v-for="(opcion, indice) in elegidas" :key="opcion.idOpcion" class="fila-tactil">
              <template #prepend>
                <v-checkbox-btn :model-value="true" @update:model-value="quitar(opcion.idOpcion)" />
              </template>
              <v-list-item-title>{{ opcion.nombre }}</v-list-item-title>
              <v-list-item-subtitle>{{ tituloTipo(opcion.tipo) }}<span v-if="opcion.idProducto"> · {{ moneda(opcion.precio) }}</span></v-list-item-subtitle>
              <template #append>
                <v-btn icon="mdi-chevron-up" variant="text" :disabled="indice === 0" aria-label="Subir" @click="elegidas = moverEnLista(elegidas, indice, -1)" />
                <v-btn icon="mdi-chevron-down" variant="text" :disabled="indice === elegidas.length - 1" aria-label="Bajar" @click="elegidas = moverEnLista(elegidas, indice, 1)" />
              </template>
            </v-list-item>
            <div v-if="!elegidas.length" class="menu-ayuda px-4">Marca abajo las opciones del grupo.</div>
          </v-list>

          <div class="menu-etiqueta">Disponibles</div>
          <v-text-field v-model="busqueda" label="Buscar" prepend-inner-icon="mdi-magnify" hide-details clearable class="mb-2" />
          <v-list density="comfortable">
            <v-list-item v-for="opcion in disponibles" :key="opcion.idOpcion" class="fila-tactil" @click="agregar(opcion)">
              <template #prepend><v-checkbox-btn :model-value="false" @update:model-value="agregar(opcion)" /></template>
              <v-list-item-title>{{ opcion.nombre }}</v-list-item-title>
              <v-list-item-subtitle>{{ tituloTipo(opcion.tipo) }} · {{ tituloSabor(opcion.sabor) }}<span v-if="opcion.idProducto"> · {{ moneda(opcion.precio) }}</span></v-list-item-subtitle>
            </v-list-item>
            <div v-if="!disponibles.length" class="menu-ayuda px-4">No hay más opciones compatibles. Créalas en la pestaña Opciones.</div>
          </v-list>
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn size="large" variant="text" @click="dialogoOpciones = false">Cancelar</v-btn>
          <v-btn size="large" color="primary" :loading="guardando" @click="guardarOpciones">Guardar {{ elegidas.length }} opciones</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <ConfirmarEliminar
      v-model="dialogoEliminar"
      :nombre="seleccionado?.nombre"
      :en-uso="enUso"
      :puede-desactivar="Boolean(seleccionado?.activo)"
      :cargando="guardando"
      @eliminar="eliminar"
      @desactivar="desactivarSeleccionado"
    />
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { api } from '../../api.js';
import ConfirmarEliminar from './ConfirmarEliminar.vue';
import { TIPOS_GRUPO, moneda, mover as moverEnLista, tituloSabor, tituloTipo } from './menu.js';

const emit = defineEmits(['cambio']);
const grupos = ref([]);
const opciones = ref([]);
const verInactivos = ref(false);
const cargando = ref(false);
const guardando = ref(false);
const error = ref('');
const errorForm = ref('');
const dialogoNombre = ref(false);
const dialogoOpciones = ref(false);
const dialogoEliminar = ref(false);
const grupoEditado = ref(null);
const seleccionado = ref(null);
const enUso = ref('');
const elegidas = ref([]);
const busqueda = ref('');
const form = reactive({ idGrupoOpciones: null, nombre: '', tipo: 'SELECCION' });

const disponibles = computed(() => {
  if (!grupoEditado.value) return [];
  const texto = (busqueda.value || '').trim().toLowerCase();
  const ya = new Set(elegidas.value.map((opcion) => opcion.idOpcion));
  return opciones.value.filter((opcion) => !ya.has(opcion.idOpcion)
    && (grupoEditado.value.tipo === 'ADICIONES' ? Boolean(opcion.idProducto) : opcion.tipo !== 'ADICION')
    && (!texto || opcion.nombre.toLowerCase().includes(texto)));
});

function tituloGrupo(valor) {
  return TIPOS_GRUPO.find((tipo) => tipo.valor === valor)?.titulo || valor;
}

async function cargar() {
  cargando.value = true;
  try {
    grupos.value = await api.get(`/menu/grupos${verInactivos.value ? '?incluirInactivas=1' : ''}`);
    error.value = '';
  } catch (err) {
    error.value = err.message;
  } finally {
    cargando.value = false;
  }
}

function abrirNuevo() {
  Object.assign(form, { idGrupoOpciones: null, nombre: '', tipo: 'SELECCION' });
  errorForm.value = '';
  dialogoNombre.value = true;
}

function abrirRenombrar(grupo) {
  Object.assign(form, { idGrupoOpciones: grupo.idGrupoOpciones, nombre: grupo.nombre, tipo: grupo.tipo });
  errorForm.value = '';
  dialogoNombre.value = true;
}

async function guardarNombre() {
  guardando.value = true;
  errorForm.value = '';
  try {
    if (form.idGrupoOpciones) {
      await api.put(`/menu/grupos/${form.idGrupoOpciones}`, { nombre: form.nombre });
      dialogoNombre.value = false;
      await cargar();
    } else {
      const creado = await api.post('/menu/grupos', { nombre: form.nombre, tipo: form.tipo });
      dialogoNombre.value = false;
      await cargar();
      await abrirOpciones({ ...creado, opciones: [] });
    }
    emit('cambio');
  } catch (err) {
    errorForm.value = err.message;
  } finally {
    guardando.value = false;
  }
}

async function abrirOpciones(grupo) {
  errorForm.value = '';
  busqueda.value = '';
  try {
    opciones.value = await api.get('/menu/opciones');
  } catch (err) {
    error.value = err.message;
    return;
  }
  grupoEditado.value = grupo;
  elegidas.value = grupo.opciones.map((opcion) => ({ ...opcion }));
  dialogoOpciones.value = true;
}

function agregar(opcion) {
  elegidas.value = [...elegidas.value, opcion];
}

function quitar(idOpcion) {
  elegidas.value = elegidas.value.filter((opcion) => opcion.idOpcion !== idOpcion);
}

async function guardarOpciones() {
  guardando.value = true;
  errorForm.value = '';
  try {
    await api.put(`/menu/grupos/${grupoEditado.value.idGrupoOpciones}/opciones`, { idOpciones: elegidas.value.map((opcion) => opcion.idOpcion) });
    dialogoOpciones.value = false;
    await cargar();
    emit('cambio');
  } catch (err) {
    errorForm.value = err.message;
  } finally {
    guardando.value = false;
  }
}

async function cambiar(grupo, cambios) {
  try {
    await api.put(`/menu/grupos/${grupo.idGrupoOpciones}`, cambios);
    await cargar();
    emit('cambio');
  } catch (err) {
    error.value = err.message;
  }
}

function pedirEliminar(grupo) {
  seleccionado.value = grupo;
  enUso.value = '';
  dialogoEliminar.value = true;
}

async function eliminar() {
  guardando.value = true;
  try {
    await api.delete(`/menu/grupos/${seleccionado.value.idGrupoOpciones}`);
    dialogoEliminar.value = false;
    await cargar();
    emit('cambio');
  } catch (err) {
    if (err.code === 'EN_USO') enUso.value = `${err.cantidadProductos} productos`;
    else {
      dialogoEliminar.value = false;
      error.value = err.message;
    }
  } finally {
    guardando.value = false;
  }
}

async function desactivarSeleccionado() {
  dialogoEliminar.value = false;
  await cambiar(seleccionado.value, { activo: false });
}

defineExpose({ cargar });
onMounted(cargar);
</script>
