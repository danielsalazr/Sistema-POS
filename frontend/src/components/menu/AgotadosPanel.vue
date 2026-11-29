<template>
  <div>
    <v-text-field v-model="busqueda" label="Buscar" prepend-inner-icon="mdi-magnify" hide-details clearable class="mb-3" />
    <v-alert v-if="error" class="mb-3" type="error" density="compact" closable @click:close="error = ''">{{ error }}</v-alert>
    <v-progress-linear v-if="cargando" indeterminate color="primary" class="mb-2" />
    <div class="menu-ayuda mb-3">Lo marcado como agotado deja de ofrecerse en todos los productos hasta que lo vuelvas a activar. No se pierde ninguna configuración.</div>

    <v-row dense>
      <v-col v-for="seccion in secciones" :key="seccion.titulo" cols="12" md="6" lg="4">
        <v-card variant="flat" border class="mb-2">
          <v-card-title class="text-subtitle-1 font-weight-bold">
            {{ seccion.titulo }}
            <v-chip v-if="seccion.agotados" size="x-small" color="error" variant="tonal" class="ml-2">{{ seccion.agotados }} agotados</v-chip>
          </v-card-title>
          <v-list density="comfortable" class="py-0">
            <v-list-item v-for="item in seccion.items" :key="item.clave" class="fila-tactil" @click="alternar(item)">
              <v-list-item-title :class="{ 'text-error': item.agotado }">{{ item.nombre }}</v-list-item-title>
              <v-list-item-subtitle v-if="item.detalle">{{ item.detalle }}</v-list-item-subtitle>
              <template #append>
                <v-switch
                  :model-value="!item.agotado"
                  color="success"
                  inset
                  hide-details
                  :loading="item.guardando ? 'primary' : false"
                  :aria-label="`${item.nombre} disponible`"
                  @click.stop
                  @update:model-value="alternar(item)"
                />
              </template>
            </v-list-item>
          </v-list>
        </v-card>
      </v-col>
    </v-row>

    <div v-if="!cargando && !secciones.length" class="menu-vacio">
      {{ busqueda ? 'Nada coincide con la búsqueda.' : 'Aún no hay opciones ni tamaños para marcar.' }}
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import { api } from '../../api.js';
import { TIPOS_OPCION } from './menu.js';

const emit = defineEmits(['cambio']);
const opciones = ref([]);
const productos = ref([]);
const busqueda = ref('');
const cargando = ref(false);
const error = ref('');

const secciones = computed(() => {
  const texto = (busqueda.value || '').trim().toLowerCase();
  const coincide = (item) => !texto || `${item.nombre} ${item.detalle || ''}`.toLowerCase().includes(texto);
  const resultado = TIPOS_OPCION.map((tipo) => ({
    titulo: tipo.plural,
    items: opciones.value.filter((opcion) => opcion.tipo === tipo.valor).map((opcion) => ({
      clave: `o${opcion.idOpcion}`, tipo: 'opcion', id: opcion.idOpcion, nombre: opcion.nombre, agotado: Boolean(opcion.agotado), guardando: false
    })).filter(coincide)
  }));
  resultado.push({
    titulo: 'Tamaños',
    items: productos.value.filter((producto) => producto.variantes.length > 1).flatMap((producto) => producto.variantes.map((variante) => ({
      clave: `v${variante.idVariante}`, tipo: 'variante', id: variante.idVariante, nombre: variante.nombreCorto, detalle: producto.nombre, agotado: Boolean(variante.agotado), guardando: false
    }))).filter(coincide)
  });
  return resultado
    .map((seccion) => ({ ...seccion, agotados: seccion.items.filter((item) => item.agotado).length }))
    .filter((seccion) => seccion.items.length);
});

async function cargar() {
  cargando.value = true;
  try {
    const [opcs, prods] = await Promise.all([api.get('/menu/opciones'), api.get('/menu/productos')]);
    opciones.value = opcs;
    productos.value = prods;
    error.value = '';
  } catch (err) {
    error.value = err.message;
  } finally {
    cargando.value = false;
  }
}

async function alternar(item) {
  const agotado = !item.agotado;
  try {
    if (item.tipo === 'opcion') {
      await api.put(`/menu/opciones/${item.id}`, { agotado });
      const opcion = opciones.value.find((registro) => registro.idOpcion === item.id);
      if (opcion) opcion.agotado = agotado ? 1 : 0;
    } else {
      await api.patch(`/menu/variantes/${item.id}/agotado`, { agotado });
      for (const producto of productos.value) {
        const variante = producto.variantes.find((registro) => registro.idVariante === item.id);
        if (variante) variante.agotado = agotado ? 1 : 0;
      }
    }
    emit('cambio');
  } catch (err) {
    error.value = err.message;
  }
}

defineExpose({ cargar });
onMounted(cargar);
</script>
