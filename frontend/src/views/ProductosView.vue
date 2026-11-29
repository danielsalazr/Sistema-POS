<template>
  <section class="page">
    <div class="page-header">
      <div>
        <div class="page-title">Productos</div>
        <div class="page-subtitle">Catalogo, existencias y precios.</div>
      </div>
      <v-btn color="primary" prepend-icon="mdi-plus" @click="nuevo">Nuevo producto</v-btn>
    </div>

    <v-alert v-if="errorLista" class="mb-3" type="error" density="compact" closable @click:close="errorLista = ''">{{ errorLista }}</v-alert>

    <v-card class="data-card" variant="flat" border>
      <v-card-text>
        <v-text-field v-model="q" label="Buscar" prepend-inner-icon="mdi-magnify" hide-details @input="load" />
        <v-chip-group v-if="lineas.length" v-model="filtroLinea" class="mt-2" color="primary" selected-class="text-primary" column>
          <v-chip value="todas" filter variant="outlined">Todas</v-chip>
          <v-chip v-for="linea in lineas" :key="linea.idLineaProducto" :value="linea.idLineaProducto" filter variant="outlined">{{ linea.nombre }}</v-chip>
          <v-chip value="sin-linea" filter variant="outlined">Sin línea</v-chip>
        </v-chip-group>
      </v-card-text>
      <v-data-table :headers="headers" :items="productosFiltrados" :loading="loading" item-value="idProducto">
        <template #item.precioVenta="{ item }">{{ currency(item.precioVenta) }}</template>
        <template #item.lineaProducto="{ item }">
          <span :class="{ 'text-medium-emphasis': !item.lineaProducto }">{{ item.lineaProducto || 'Sin línea' }}</span>
        </template>
        <template #item.actions="{ item }">
          <v-btn icon="mdi-pencil" size="small" variant="text" @click="editar(item)" />
          <v-btn icon="mdi-delete" size="small" variant="text" color="error" @click="eliminar(item)" />
        </template>
      </v-data-table>
    </v-card>

    <v-dialog v-model="dialog" max-width="720" :fullscreen="$vuetify.display.xs">
      <v-card>
        <v-card-title>{{ form.idProducto ? 'Editar producto' : 'Nuevo producto' }}</v-card-title>
        <v-card-text>
          <v-alert v-if="errorForm" class="mb-3" type="error" density="compact">{{ errorForm }}</v-alert>
          <div class="form-grid">
            <v-text-field v-model="form.codigoBarras" label="Codigo o ID del producto" hint="Sugerido automaticamente, editable" persistent-hint />
            <v-text-field v-model="form.descripcion" label="Descripcion" />
            <v-select
              v-model="form.idLineaProducto"
              :items="opcionesLinea"
              item-title="nombre"
              item-value="idLineaProducto"
              label="Línea de producto"
              prepend-inner-icon="mdi-shape-outline"
              :hint="lineas.length ? '' : 'Crea las líneas en Clasificación'"
              persistent-hint
            />
            <v-text-field v-model.number="form.precioCompra" label="Precio compra" type="number" />
            <v-text-field v-model.number="form.precioVenta" label="Precio venta" type="number" />
            <v-text-field v-model.number="form.existencia" label="Existencia" type="number" />
            <v-text-field v-model.number="form.stock" label="Stock minimo" type="number" />
          </div>
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn variant="text" @click="dialog = false">Cancelar</v-btn>
          <v-btn color="primary" :loading="saving" @click="guardar">Guardar</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <v-dialog v-model="codigoDuplicadoDialog" max-width="460">
      <v-card>
        <v-card-title>Codigo ya existente</v-card-title>
        <v-card-text>
          <v-alert type="error" variant="tonal" density="compact">
            Ya existe un producto con el codigo {{ codigoDuplicado }}. Modifica el codigo para poder guardar este producto.
          </v-alert>
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn color="primary" @click="codigoDuplicadoDialog = false">Entendido</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </section>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { api } from '../api.js';

const loading = ref(false);
const saving = ref(false);
const dialog = ref(false);
const codigoDuplicadoDialog = ref(false);
const q = ref('');
const codigoDuplicado = ref('');
const productos = ref([]);
const lineasTodas = ref([]);
const filtroLinea = ref('todas');
const errorForm = ref('');
const errorLista = ref('');
const form = reactive(empty());

const lineas = computed(() => lineasTodas.value.filter((linea) => linea.activa));
const opcionesLinea = computed(() => {
  const actual = lineasTodas.value.find((linea) => linea.idLineaProducto === form.idLineaProducto && !linea.activa);
  return [
    { idLineaProducto: null, nombre: 'Sin línea' },
    ...lineas.value,
    ...(actual ? [{ ...actual, nombre: `${actual.nombre} (inactiva)` }] : [])
  ];
});
const productosFiltrados = computed(() => {
  if (filtroLinea.value === 'todas' || filtroLinea.value === undefined) return productos.value;
  if (filtroLinea.value === 'sin-linea') return productos.value.filter((producto) => !producto.idLineaProducto);
  return productos.value.filter((producto) => producto.idLineaProducto === filtroLinea.value);
});

const headers = [
  { title: 'Codigo', key: 'codigoBarras' },
  { title: 'Descripcion', key: 'descripcion' },
  { title: 'Línea', key: 'lineaProducto' },
  { title: 'Precio venta', key: 'precioVenta' },
  { title: 'Existencia', key: 'existencia' },
  { title: 'Stock', key: 'stock' },
  { title: '', key: 'actions', sortable: false, align: 'end' }
];

function empty() {
  return { idProducto: null, codigoBarras: '', descripcion: '', precioCompra: 0, precioVenta: 0, existencia: 0, stock: 0, idLineaProducto: null };
}

function currency(value) {
  return new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(value || 0);
}

async function load() {
  loading.value = true;
  try {
    productos.value = await api.get(`/productos?q=${encodeURIComponent(q.value)}`);
  } finally {
    loading.value = false;
  }
}

async function cargarLineas() {
  try {
    lineasTodas.value = await api.get('/lineas-producto?incluirInactivas=1');
  } catch {
    lineasTodas.value = [];
  }
}

async function sugerirCodigoProducto() {
  const payload = await api.get('/productos/siguiente-codigo');
  return payload.codigoBarras || '';
}

async function nuevo() {
  Object.assign(form, empty());
  errorForm.value = '';
  try {
    form.codigoBarras = await sugerirCodigoProducto();
  } catch (_err) {
    form.codigoBarras = '';
  }
  dialog.value = true;
}

function editar(item) {
  Object.assign(form, empty(), item);
  errorForm.value = '';
  dialog.value = true;
}

async function guardar() {
  saving.value = true;
  errorForm.value = '';
  try {
    if (form.idProducto) await api.put(`/productos/${form.idProducto}`, form);
    else await api.post('/productos', form);
    dialog.value = false;
    await load();
  } catch (err) {
    if (err.code === 'PRODUCTO_CODIGO_DUPLICADO') {
      codigoDuplicado.value = err.codigoBarras || form.codigoBarras;
      codigoDuplicadoDialog.value = true;
      return;
    }
    errorForm.value = err.message;
  } finally {
    saving.value = false;
  }
}

async function eliminar(item) {
  errorLista.value = '';
  try {
    await api.delete(`/productos/${item.idProducto}`);
    await load();
  } catch (err) {
    // 409 EN_MENU (feature 004): el producto esta enlazado a un tamano o a una opcion del menu.
    errorLista.value = err.message;
  }
}

onMounted(() => Promise.all([load(), cargarLineas()]));
</script>
