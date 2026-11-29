<template>
  <div>
    <div class="menu-toolbar">
      <v-btn color="primary" size="large" prepend-icon="mdi-plus" @click="abrir()">Nueva categoría</v-btn>
      <v-spacer />
      <v-switch v-model="verInactivas" label="Ver inactivas" color="primary" density="compact" hide-details @update:model-value="cargar" />
    </div>

    <v-alert v-if="error" class="mb-3" type="error" density="compact" closable @click:close="error = ''">{{ error }}</v-alert>
    <v-progress-linear v-if="cargando" indeterminate color="primary" class="mb-2" />

    <v-row dense>
      <v-col v-for="(categoria, indice) in categorias" :key="categoria.idCategoriaMenu" cols="12" sm="6" lg="4">
        <v-card class="menu-card" variant="flat" border :class="{ 'menu-card--inactivo': !categoria.activa }">
          <div class="menu-card__barra" :style="{ background: categoria.color }" />
          <div class="menu-card__cuerpo">
            <v-avatar :color="categoria.color" size="44"><v-icon :icon="categoria.icono" color="white" /></v-avatar>
            <div class="menu-card__texto">
              <div class="menu-card__nombre">{{ categoria.nombre }}</div>
              <div class="menu-card__detalle">
                {{ categoria.cantidadProductos }} productos
                <v-chip v-if="!categoria.activa" size="x-small" variant="tonal">Inactiva</v-chip>
              </div>
            </div>
            <div class="menu-card__orden">
              <v-btn icon="mdi-chevron-up" variant="text" :disabled="indice === 0 || verInactivas" aria-label="Subir" @click="mover(indice, -1)" />
              <v-btn icon="mdi-chevron-down" variant="text" :disabled="indice === categorias.length - 1 || verInactivas" aria-label="Bajar" @click="mover(indice, 1)" />
            </div>
            <v-menu location="bottom end">
              <template #activator="{ props: menuProps }">
                <v-btn v-bind="menuProps" icon="mdi-dots-vertical" variant="text" :aria-label="`Acciones de ${categoria.nombre}`" />
              </template>
              <v-list density="comfortable" min-width="220">
                <v-list-item prepend-icon="mdi-pencil" title="Editar" @click="abrir(categoria)" />
                <v-list-item
                  :prepend-icon="categoria.activa ? 'mdi-eye-off' : 'mdi-eye'"
                  :title="categoria.activa ? 'Desactivar' : 'Activar'"
                  @click="cambiarActiva(categoria, !categoria.activa)"
                />
                <v-list-item prepend-icon="mdi-delete" title="Eliminar" base-color="error" @click="pedirEliminar(categoria)" />
              </v-list>
            </v-menu>
          </div>
        </v-card>
      </v-col>
    </v-row>
    <div v-if="verInactivas && categorias.length" class="menu-ayuda">Para reordenar, apaga "Ver inactivas".</div>

    <div v-if="!cargando && !categorias.length" class="menu-vacio">
      Aún no hay categorías. Crea las que verás en la pantalla de pedidos, por ejemplo Fresas, Crepes de dulce, Crepes de sal, Burritos y Bebidas.
    </div>

    <v-dialog v-model="dialogo" max-width="560" :fullscreen="$vuetify.display.xs">
      <v-card>
        <v-card-title>{{ form.idCategoriaMenu ? 'Editar categoría' : 'Nueva categoría' }}</v-card-title>
        <v-card-text>
          <v-alert v-if="errorForm" class="mb-3" type="error" density="compact">{{ errorForm }}</v-alert>
          <v-text-field v-model="form.nombre" label="Nombre" />
          <div class="menu-etiqueta">Color</div>
          <div class="paleta">
            <button
              v-for="color in COLORES_CATEGORIA"
              :key="color"
              type="button"
              class="paleta__color"
              :class="{ 'paleta__color--activo': form.color === color }"
              :style="{ background: color }"
              :aria-label="`Color ${color}`"
              @click="form.color = color"
            >
              <v-icon v-if="form.color === color" icon="mdi-check" color="white" />
            </button>
          </div>
          <div class="menu-etiqueta">Ícono</div>
          <div class="paleta">
            <button
              v-for="icono in ICONOS_CATEGORIA"
              :key="icono"
              type="button"
              class="paleta__icono"
              :class="{ 'paleta__icono--activo': form.icono === icono }"
              :style="form.icono === icono ? { background: form.color, color: 'white' } : {}"
              :aria-label="icono"
              @click="form.icono = icono"
            >
              <v-icon :icon="icono" />
            </button>
          </div>
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn size="large" variant="text" @click="dialogo = false">Cancelar</v-btn>
          <v-btn size="large" color="primary" :loading="guardando" :disabled="!form.nombre.trim()" @click="guardar">Guardar</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <ConfirmarEliminar
      v-model="dialogoEliminar"
      :nombre="seleccionada?.nombre"
      :en-uso="enUso"
      :puede-desactivar="Boolean(seleccionada?.activa)"
      :cargando="guardando"
      @eliminar="eliminar"
      @desactivar="desactivarSeleccionada"
    />
  </div>
</template>

<script setup>
import { onMounted, reactive, ref } from 'vue';
import { api } from '../../api.js';
import ConfirmarEliminar from './ConfirmarEliminar.vue';
import { COLORES_CATEGORIA, ICONOS_CATEGORIA, mover as moverEnLista } from './menu.js';

const emit = defineEmits(['cambio']);
const categorias = ref([]);
const verInactivas = ref(false);
const cargando = ref(false);
const guardando = ref(false);
const error = ref('');
const errorForm = ref('');
const dialogo = ref(false);
const dialogoEliminar = ref(false);
const seleccionada = ref(null);
const enUso = ref('');
const form = reactive({ idCategoriaMenu: null, nombre: '', color: COLORES_CATEGORIA[0], icono: ICONOS_CATEGORIA[0] });

async function cargar() {
  cargando.value = true;
  try {
    categorias.value = await api.get(`/menu/categorias${verInactivas.value ? '?incluirInactivas=1' : ''}`);
    error.value = '';
  } catch (err) {
    error.value = err.message;
  } finally {
    cargando.value = false;
  }
}

function abrir(categoria = null) {
  Object.assign(form, categoria
    ? { idCategoriaMenu: categoria.idCategoriaMenu, nombre: categoria.nombre, color: categoria.color, icono: categoria.icono }
    : { idCategoriaMenu: null, nombre: '', color: COLORES_CATEGORIA[categorias.value.length % COLORES_CATEGORIA.length], icono: ICONOS_CATEGORIA[0] });
  errorForm.value = '';
  dialogo.value = true;
}

async function guardar() {
  guardando.value = true;
  errorForm.value = '';
  try {
    const cuerpo = { nombre: form.nombre, color: form.color, icono: form.icono };
    if (form.idCategoriaMenu) await api.put(`/menu/categorias/${form.idCategoriaMenu}`, cuerpo);
    else await api.post('/menu/categorias', cuerpo);
    dialogo.value = false;
    await cargar();
    emit('cambio');
  } catch (err) {
    errorForm.value = err.message;
  } finally {
    guardando.value = false;
  }
}

async function mover(indice, direccion) {
  const anterior = categorias.value;
  categorias.value = moverEnLista(categorias.value, indice, direccion);
  try {
    // El orden se guarda sobre todas las categorias (activas e inactivas): las inactivas van al final.
    const todas = await api.get('/menu/categorias?incluirInactivas=1');
    const inactivas = todas.filter((categoria) => !categoria.activa).map((categoria) => categoria.idCategoriaMenu);
    await api.put('/menu/categorias/orden', { ids: [...categorias.value.map((categoria) => categoria.idCategoriaMenu), ...inactivas] });
    emit('cambio');
  } catch (err) {
    categorias.value = anterior;
    error.value = err.message;
  }
}

async function cambiarActiva(categoria, activa) {
  try {
    await api.put(`/menu/categorias/${categoria.idCategoriaMenu}`, { activa });
    await cargar();
    emit('cambio');
  } catch (err) {
    error.value = err.message;
  }
}

function pedirEliminar(categoria) {
  seleccionada.value = categoria;
  enUso.value = '';
  dialogoEliminar.value = true;
}

async function eliminar() {
  guardando.value = true;
  try {
    await api.delete(`/menu/categorias/${seleccionada.value.idCategoriaMenu}`);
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

async function desactivarSeleccionada() {
  dialogoEliminar.value = false;
  await cambiarActiva(seleccionada.value, false);
}

defineExpose({ cargar });
onMounted(cargar);
</script>

<style scoped>
.paleta {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin: 6px 0 16px;
}

.paleta__color,
.paleta__icono {
  width: 48px;
  height: 48px;
  border-radius: 10px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 2px solid transparent;
  cursor: pointer;
}

.paleta__color--activo {
  border-color: #1d2939;
}

.paleta__icono {
  background: #f2f4f7;
  color: #344054;
}

.paleta__icono--activo {
  border-color: #1d2939;
}
</style>
