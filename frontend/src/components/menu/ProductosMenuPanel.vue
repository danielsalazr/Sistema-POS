<template>
  <div>
    <div class="menu-toolbar">
      <v-btn color="primary" size="large" prepend-icon="mdi-plus" :disabled="!categorias.length" @click="abrirEditor(null)">Producto</v-btn>
      <v-btn size="large" variant="tonal" prepend-icon="mdi-playlist-plus" :disabled="!categorias.length" @click="dialogoSimples = true">Simples</v-btn>
      <v-spacer />
      <v-switch v-model="verInactivos" label="Ver inactivos" color="primary" density="compact" hide-details @update:model-value="cargar" />
    </div>

    <v-alert v-if="!cargando && !categorias.length" type="info" variant="tonal" class="mb-3">Crea primero las categorías en la pestaña Categorías.</v-alert>

    <v-chip-group v-if="categorias.length" v-model="filtroCategoria" color="primary" column>
      <v-chip :value="0" filter variant="outlined" size="large">Todas</v-chip>
      <v-chip v-for="categoria in categorias" :key="categoria.idCategoriaMenu" :value="categoria.idCategoriaMenu" filter variant="outlined" size="large">
        <v-icon :icon="categoria.icono" :color="categoria.color" start />{{ categoria.nombre }}
      </v-chip>
    </v-chip-group>

    <v-alert v-if="error" class="my-3" type="error" density="compact" closable @click:close="error = ''">{{ error }}</v-alert>
    <v-progress-linear v-if="cargando" indeterminate color="primary" class="my-2" />

    <v-row dense class="mt-1">
      <v-col v-for="producto in filtrados" :key="producto.idProductoMenu" cols="12" sm="6" lg="4">
        <v-card class="menu-card" variant="flat" border :class="{ 'menu-card--inactivo': !producto.activo }" @click="abrirEditor(producto.idProductoMenu)">
          <div class="menu-card__barra" :style="{ background: producto.color }" />
          <div class="menu-card__cuerpo">
            <div class="menu-card__texto">
              <div class="menu-card__nombre">{{ producto.nombre }}</div>
              <div class="menu-card__detalle">
                <span>{{ producto.categoria }}</span>
                <span v-if="producto.cantidadVariantes > 1">{{ producto.cantidadVariantes }} tamaños</span>
                <span>{{ producto.cantidadVariantes > 1 ? 'desde ' : '' }}{{ moneda(producto.precioDesde) }}</span>
                <v-chip v-if="!producto.completo" size="x-small" color="warning" variant="tonal" prepend-icon="mdi-alert">Incompleto</v-chip>
                <v-chip v-if="!producto.activo" size="x-small" variant="tonal">Inactivo</v-chip>
                <v-chip v-if="producto.cantidadVariantes === 1 && !producto.cantidadGrupos" size="x-small" variant="tonal">Simple</v-chip>
              </div>
            </div>
            <div v-if="filtroCategoria && !verInactivos" class="menu-card__orden" @click.stop>
              <v-btn icon="mdi-chevron-up" variant="text" :disabled="indiceEnFiltro(producto) === 0" aria-label="Subir" @click="mover(producto, -1)" />
              <v-btn icon="mdi-chevron-down" variant="text" :disabled="indiceEnFiltro(producto) === filtrados.length - 1" aria-label="Bajar" @click="mover(producto, 1)" />
            </div>
            <v-menu location="bottom end">
              <template #activator="{ props: menuProps }">
                <v-btn v-bind="menuProps" icon="mdi-dots-vertical" variant="text" :aria-label="`Acciones de ${producto.nombre}`" @click.stop />
              </template>
              <v-list density="comfortable" min-width="220">
                <v-list-item prepend-icon="mdi-pencil" title="Editar" @click="abrirEditor(producto.idProductoMenu)" />
                <v-list-item prepend-icon="mdi-content-copy" title="Copiar" @click="pedirCopia(producto)" />
                <v-list-item
                  :prepend-icon="producto.activo ? 'mdi-eye-off' : 'mdi-eye'"
                  :title="producto.activo ? 'Desactivar' : 'Activar'"
                  @click="cambiarActivo(producto)"
                />
                <v-list-item prepend-icon="mdi-delete" title="Eliminar" base-color="error" @click="pedirEliminar(producto)" />
              </v-list>
            </v-menu>
          </div>
        </v-card>
      </v-col>
    </v-row>
    <div v-if="!filtroCategoria && filtrados.length > 1" class="menu-ayuda mt-2">Para reordenar, elige una categoría.</div>

    <div v-if="!cargando && categorias.length && !filtrados.length" class="menu-vacio">
      Aún no hay productos{{ filtroCategoria ? ' en esta categoría' : '' }}. Usa "+ Producto" para uno con tamaños y opciones, o "Simples" para agregar varios productos sin opciones.
    </div>

    <ProductoMenuEditor
      v-model="dialogoEditor"
      :id-producto-menu="idEditando"
      :id-categoria-menu="filtroCategoria || null"
      @guardado="alGuardar"
      @update:model-value="(abierto) => { if (!abierto) cargar(); }"
    />

    <AgregarProductosSimplesDialog
      v-model="dialogoSimples"
      :categorias="categorias"
      :id-categoria-inicial="filtroCategoria || null"
      :productos-menu="productos"
      @agregados="cargar"
    />

    <v-dialog v-model="dialogoCopia" max-width="520" :fullscreen="$vuetify.display.xs">
      <v-card>
        <v-card-title>Copiar "{{ seleccionado?.nombre }}"</v-card-title>
        <v-card-text>
          <v-alert v-if="errorForm" class="mb-3" type="error" density="compact">{{ errorForm }}</v-alert>
          <v-text-field v-model="nombreCopia" label="Nombre del producto nuevo" />
          <div class="menu-ayuda">Se copian grupos, reglas, receta y adiciones. Los tamaños quedan sin producto: enlázalos al editarlo.</div>
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn size="large" variant="text" @click="dialogoCopia = false">Cancelar</v-btn>
          <v-btn size="large" color="primary" :loading="guardando" :disabled="!nombreCopia.trim()" @click="copiar">Copiar</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <ConfirmarEliminar
      v-model="dialogoEliminar"
      :nombre="seleccionado?.nombre"
      :cargando="guardando"
      @eliminar="eliminar"
    />
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { api } from '../../api.js';
import AgregarProductosSimplesDialog from './AgregarProductosSimplesDialog.vue';
import ConfirmarEliminar from './ConfirmarEliminar.vue';
import ProductoMenuEditor from './ProductoMenuEditor.vue';
import { moneda, mover as moverEnLista } from './menu.js';

const emit = defineEmits(['cambio']);
const productos = ref([]);
const categorias = ref([]);
const filtroCategoria = ref(0);
const verInactivos = ref(false);
const cargando = ref(false);
const guardando = ref(false);
const error = ref('');
const errorForm = ref('');
const dialogoEditor = ref(false);
const dialogoSimples = ref(false);
const dialogoCopia = ref(false);
const dialogoEliminar = ref(false);
const idEditando = ref(null);
const seleccionado = ref(null);
const nombreCopia = ref('');

const filtrados = computed(() => productos.value.filter((producto) => !filtroCategoria.value || producto.idCategoriaMenu === filtroCategoria.value));

function indiceEnFiltro(producto) {
  return filtrados.value.indexOf(producto);
}

async function cargar() {
  cargando.value = true;
  try {
    const [cats, prods] = await Promise.all([
      api.get('/menu/categorias'),
      api.get(`/menu/productos${verInactivos.value ? '?incluirInactivos=1' : ''}`)
    ]);
    categorias.value = cats;
    productos.value = prods;
    error.value = '';
  } catch (err) {
    error.value = err.message;
  } finally {
    cargando.value = false;
  }
}

function abrirEditor(idProductoMenu) {
  idEditando.value = idProductoMenu;
  dialogoEditor.value = true;
}

function alGuardar(producto) {
  idEditando.value = producto.idProductoMenu;
  emit('cambio');
}

async function mover(producto, direccion) {
  const lista = moverEnLista(filtrados.value, indiceEnFiltro(producto), direccion);
  try {
    // Se envia el orden de todos los productos de la categoria, incluidos los inactivos al final.
    const todos = await api.get(`/menu/productos?incluirInactivos=1&idCategoriaMenu=${filtroCategoria.value}`);
    const visibles = lista.map((item) => item.idProductoMenu);
    const resto = todos.map((item) => item.idProductoMenu).filter((id) => !visibles.includes(id));
    await api.put('/menu/productos/orden', { idCategoriaMenu: filtroCategoria.value, ids: [...visibles, ...resto] });
    await cargar();
  } catch (err) {
    error.value = err.message;
  }
}

async function cambiarActivo(producto) {
  try {
    const arbol = await api.get(`/menu/productos/${producto.idProductoMenu}`);
    await api.put(`/menu/productos/${producto.idProductoMenu}`, { ...arbol, activo: !arbol.activo });
    await cargar();
    emit('cambio');
  } catch (err) {
    error.value = err.message;
  }
}

function pedirCopia(producto) {
  seleccionado.value = producto;
  nombreCopia.value = `${producto.nombre} (copia)`;
  errorForm.value = '';
  dialogoCopia.value = true;
}

async function copiar() {
  guardando.value = true;
  errorForm.value = '';
  try {
    const copia = await api.post(`/menu/productos/${seleccionado.value.idProductoMenu}/copiar`, { nombre: nombreCopia.value });
    dialogoCopia.value = false;
    await cargar();
    emit('cambio');
    abrirEditor(copia.idProductoMenu);
  } catch (err) {
    errorForm.value = err.message;
  } finally {
    guardando.value = false;
  }
}

function pedirEliminar(producto) {
  seleccionado.value = producto;
  dialogoEliminar.value = true;
}

async function eliminar() {
  guardando.value = true;
  try {
    await api.delete(`/menu/productos/${seleccionado.value.idProductoMenu}`);
    dialogoEliminar.value = false;
    await cargar();
    emit('cambio');
  } catch (err) {
    dialogoEliminar.value = false;
    error.value = err.message;
  } finally {
    guardando.value = false;
  }
}

defineExpose({ cargar });
onMounted(cargar);
</script>
