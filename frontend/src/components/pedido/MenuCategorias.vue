<template>
  <div>
    <div v-if="categoria" class="menu-pedido__titulo">
      <v-btn variant="tonal" size="large" prepend-icon="mdi-arrow-left" @click="categoria = null">Categorías</v-btn>
      <div class="menu-pedido__nombre">
        <v-icon :icon="categoria.icono" :color="categoria.color" class="mr-1" />{{ categoria.nombre }}
      </div>
    </div>

    <div class="tarjetas">
      <template v-if="!categoria">
        <button
          v-for="item in categorias"
          :key="item.idCategoriaMenu"
          type="button"
          class="tarjeta tarjeta--categoria"
          :style="{ '--color': item.color }"
          @click="elegirCategoria(item)"
        >
          <v-icon :icon="item.icono" size="40" class="tarjeta__icono" />
          <span class="tarjeta__nombre">{{ item.nombre }}</span>
          <span class="tarjeta__detalle">{{ item.productos.length }} productos</span>
        </button>
      </template>
      <template v-else>
        <button
          v-for="producto in categoria.productos"
          :key="producto.idProductoMenu"
          type="button"
          class="tarjeta tarjeta--producto"
          :style="{ '--color': categoria.color }"
          @click="emit('producto', producto)"
        >
          <span class="tarjeta__nombre">{{ producto.nombre }}</span>
          <span class="tarjeta__precio">{{ producto.variantes.length > 1 ? 'desde ' : '' }}{{ moneda(producto.precioDesde) }}</span>
          <v-icon v-if="producto.simple" icon="mdi-plus-circle" class="tarjeta__agregar" />
        </button>
      </template>
    </div>
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import { moneda } from '../menu/menu.js';
import { usePedidoGuiado } from '../../pedido/pedidoGuiado.js';

const emit = defineEmits(['producto']);
const { estado } = usePedidoGuiado();
const idCategoria = ref(null);

const categorias = computed(() => estado.carta?.categorias || []);
const categoria = computed({
  get: () => categorias.value.find((item) => item.idCategoriaMenu === idCategoria.value) || null,
  set: (valor) => { idCategoria.value = valor?.idCategoriaMenu ?? null; }
});

function elegirCategoria(item) {
  idCategoria.value = item.idCategoriaMenu;
}

// Si la categoria elegida desaparece al recargar la carta, se vuelve a las categorias.
watch(categorias, () => {
  if (idCategoria.value && !categoria.value) idCategoria.value = null;
});

defineExpose({ volver: () => { idCategoria.value = null; } });
</script>

<style scoped>
.menu-pedido__titulo {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  margin-bottom: 12px;
}

.menu-pedido__nombre {
  font-size: 1.25rem;
  font-weight: 700;
}

.tarjetas {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  gap: 12px;
}

.tarjeta {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: flex-end;
  gap: 4px;
  min-height: 112px;
  padding: 14px;
  border-radius: 14px;
  border: 1px solid #e4e7ec;
  border-left: 8px solid var(--color);
  background: #fff;
  text-align: left;
  cursor: pointer;
  transition: transform 0.1s ease, box-shadow 0.1s ease;
}

.tarjeta:active {
  transform: scale(0.97);
}

.tarjeta--categoria {
  background: color-mix(in srgb, var(--color) 10%, white);
}

.tarjeta__icono {
  color: var(--color);
  margin-bottom: auto;
}

.tarjeta__nombre {
  font-size: 1.05rem;
  font-weight: 700;
  line-height: 1.2;
  overflow-wrap: anywhere;
}

.tarjeta__detalle,
.tarjeta__precio {
  color: #475467;
  font-size: 0.9rem;
}

.tarjeta__precio {
  font-weight: 600;
}

.tarjeta__agregar {
  position: absolute;
  top: 10px;
  right: 10px;
  color: var(--color);
}
</style>
