<template>
  <v-dialog :model-value="modelValue" max-width="620" :fullscreen="$vuetify.display.xs" scrollable @update:model-value="emit('update:modelValue', $event)">
    <v-card>
      <v-card-title class="d-flex align-center">
        <span class="flex-grow-1">Agregar productos simples</span>
        <v-btn icon="mdi-close" variant="text" aria-label="Cerrar" @click="emit('update:modelValue', false)" />
      </v-card-title>
      <v-card-text>
        <div class="menu-ayuda mb-3">Para productos sin tamaños ni opciones (bebidas, postres…): se agregan al pedido con un toque.</div>
        <v-alert v-if="error" type="error" density="compact" class="mb-3">{{ error }}</v-alert>
        <v-alert v-if="resultado" type="success" variant="tonal" density="compact" class="mb-3">
          {{ resultado.creados.length }} agregados.
          <div v-for="omitido in resultado.omitidos" :key="omitido.idProducto" class="text-medium-emphasis">{{ omitido.motivo }}</div>
        </v-alert>
        <v-select v-model="idCategoriaMenu" :items="categorias" item-title="nombre" item-value="idCategoriaMenu" label="Categoría" />
        <v-text-field v-model="busqueda" label="Buscar producto" prepend-inner-icon="mdi-magnify" hide-details clearable class="mb-2" />
        <v-list density="comfortable">
          <v-list-item v-for="producto in filtrados" :key="producto.idProducto" class="fila-tactil" @click="alternar(producto.idProducto)">
            <template #prepend><v-checkbox-btn :model-value="elegidos.includes(producto.idProducto)" @click.stop="alternar(producto.idProducto)" /></template>
            <v-list-item-title>{{ producto.descripcion }}</v-list-item-title>
            <v-list-item-subtitle>
              {{ moneda(producto.precioVenta) }} · {{ producto.lineaProducto || 'Sin línea' }}
              <span v-if="enMenu.has(producto.idProducto)" class="text-warning"> · ya está en el menú</span>
            </v-list-item-subtitle>
          </v-list-item>
        </v-list>
      </v-card-text>
      <v-card-actions>
        <v-spacer />
        <v-btn size="large" color="primary" variant="flat" block :loading="guardando" :disabled="!elegidos.length || !idCategoriaMenu" @click="agregar">
          Agregar {{ elegidos.length }} productos
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import { api } from '../../api.js';
import { moneda } from './menu.js';

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  categorias: { type: Array, default: () => [] },
  idCategoriaInicial: { type: Number, default: null },
  productosMenu: { type: Array, default: () => [] }
});
const emit = defineEmits(['update:modelValue', 'agregados']);

const productos = ref([]);
const elegidos = ref([]);
const busqueda = ref('');
const idCategoriaMenu = ref(null);
const guardando = ref(false);
const error = ref('');
const resultado = ref(null);

const enMenu = computed(() => new Set(props.productosMenu.flatMap((producto) => (producto.variantes || []).map((variante) => variante.idProducto))));
const filtrados = computed(() => {
  const texto = (busqueda.value || '').trim().toLowerCase();
  return productos.value.filter((producto) => !texto || producto.descripcion.toLowerCase().includes(texto));
});

function alternar(idProducto) {
  elegidos.value = elegidos.value.includes(idProducto)
    ? elegidos.value.filter((valor) => valor !== idProducto)
    : [...elegidos.value, idProducto];
}

async function agregar() {
  guardando.value = true;
  error.value = '';
  try {
    resultado.value = await api.post('/menu/productos/desde-productos', { idCategoriaMenu: idCategoriaMenu.value, idProductos: elegidos.value });
    elegidos.value = [];
    emit('agregados', resultado.value);
  } catch (err) {
    error.value = err.message;
  } finally {
    guardando.value = false;
  }
}

watch(() => props.modelValue, async (abierto) => {
  if (!abierto) return;
  elegidos.value = [];
  busqueda.value = '';
  resultado.value = null;
  error.value = '';
  idCategoriaMenu.value = props.idCategoriaInicial || props.categorias[0]?.idCategoriaMenu || null;
  try {
    productos.value = await api.get('/productos');
  } catch (err) {
    error.value = err.message;
  }
});
</script>
