<template>
  <div class="pedido">
    <div class="pedido__encabezado">
      <div class="pedido__titulo">
        {{ estado.idVentaEditando ? `Pedido #${estado.idVentaEditando}` : 'Pedido' }}
        <span class="pedido__conteo">{{ cantidadProductos }} {{ cantidadProductos === 1 ? 'producto' : 'productos' }}</span>
      </div>
      <v-btn v-if="itemsDescritos.length" variant="text" size="small" color="error" @click="confirmarVaciar = true">Vaciar</v-btn>
    </div>

    <div v-if="!itemsDescritos.length" class="pedido__vacio">
      <v-icon icon="mdi-gesture-tap" size="40" />
      <div>Toca un producto del menú para agregarlo.</div>
    </div>

    <div class="pedido__lista">
      <div v-for="item in itemsDescritos" :key="item.clave" class="item" :class="{ 'item--problema': item.problemas.length }" :style="{ '--color': item.color || '#98a2b3' }">
        <div class="item__fila">
          <div class="item__texto">
            <div class="item__nombre">{{ item.entrada.cantidad }} × {{ item.nombre }}<span v-if="item.variante"> · {{ item.variante }}</span></div>
            <div v-if="item.resumen" class="item__resumen">{{ item.resumen }}</div>
            <div v-if="item.entrada.nota" class="item__nota">Nota: {{ item.entrada.nota }}</div>
            <div v-for="problema in item.problemas" :key="problema" class="item__problema"><v-icon icon="mdi-alert" size="16" /> {{ problema }}</div>
          </div>
          <div class="item__total">{{ moneda(item.total) }}</div>
        </div>
        <div class="item__acciones">
          <v-btn icon="mdi-minus" variant="text" :disabled="item.entrada.cantidad <= 1" aria-label="Una unidad menos" @click="cambiarCantidadItem(item.clave, -1)" />
          <v-btn icon="mdi-plus" variant="text" aria-label="Una unidad más" @click="cambiarCantidadItem(item.clave, 1)" />
          <v-spacer />
          <v-btn icon="mdi-pencil" variant="text" aria-label="Editar producto" @click="emit('editar', item.clave)" />
          <v-btn icon="mdi-content-copy" variant="text" aria-label="Duplicar producto" @click="duplicarItem(item.clave)" />
          <v-btn icon="mdi-delete-outline" variant="text" color="error" aria-label="Quitar producto" @click="quitarItem(item.clave)" />
        </div>
      </div>
    </div>

    <div class="pedido__pie">
      <div class="pedido__total">
        <span>Total</span>
        <strong>{{ moneda(total) }}</strong>
      </div>
      <v-alert v-if="hayProblemas" type="warning" variant="tonal" density="compact" class="mb-2">Corrige los productos marcados antes de cobrar.</v-alert>
      <v-btn color="primary" size="x-large" block :disabled="!itemsDescritos.length || hayProblemas" prepend-icon="mdi-cash-register" @click="emit('cobrar')">
        {{ estado.idVentaEditando ? 'Revisar y guardar' : 'Cobrar' }}
      </v-btn>
    </div>

    <v-dialog v-model="confirmarVaciar" max-width="420">
      <v-card>
        <v-card-title>¿Vaciar el pedido?</v-card-title>
        <v-card-text>Se quitan todos los productos{{ estado.idVentaEditando ? ' y se deja de editar el pedido registrado (no se borra nada guardado)' : '' }}.</v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn size="large" variant="text" @click="confirmarVaciar = false">Cancelar</v-btn>
          <v-btn size="large" color="error" @click="vaciar">Vaciar</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </div>
</template>

<script setup>
import { ref } from 'vue';
import { moneda } from '../menu/menu.js';
import { usePedidoGuiado } from '../../pedido/pedidoGuiado.js';

const emit = defineEmits(['editar', 'cobrar', 'vaciado']);
const { estado, itemsDescritos, total, cantidadProductos, hayProblemas, duplicarItem, quitarItem, cambiarCantidadItem, vaciarPedido } = usePedidoGuiado();
const confirmarVaciar = ref(false);

function vaciar() {
  vaciarPedido();
  confirmarVaciar.value = false;
  emit('vaciado');
}
</script>

<style scoped>
.pedido {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}

.pedido__encabezado {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 4px 4px 8px;
}

.pedido__titulo {
  font-size: 1.15rem;
  font-weight: 700;
}

.pedido__conteo {
  margin-left: 6px;
  color: #667085;
  font-size: 0.85rem;
  font-weight: 500;
}

.pedido__vacio {
  display: grid;
  justify-items: center;
  gap: 8px;
  padding: 32px 12px;
  color: #98a2b3;
  text-align: center;
}

.pedido__lista {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: grid;
  align-content: start;
  gap: 8px;
}

.item {
  border: 1px solid #e4e7ec;
  border-left: 5px solid var(--color);
  border-radius: 10px;
  padding: 8px 4px 0 10px;
  background: #fff;
}

.item--problema {
  border-color: rgb(var(--v-theme-warning));
}

.item__fila {
  display: flex;
  gap: 8px;
}

.item__texto {
  flex: 1;
  min-width: 0;
}

.item__nombre {
  font-weight: 650;
  overflow-wrap: anywhere;
}

.item__resumen,
.item__nota {
  color: #475467;
  font-size: 0.88rem;
  overflow-wrap: anywhere;
}

.item__problema {
  color: rgb(var(--v-theme-warning));
  font-size: 0.88rem;
  font-weight: 600;
}

.item__total {
  font-weight: 700;
  white-space: nowrap;
  padding-right: 6px;
}

.item__acciones {
  display: flex;
  align-items: center;
}

.pedido__pie {
  padding-top: 10px;
  border-top: 1px solid #e4e7ec;
  margin-top: 8px;
}

.pedido__total {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  font-size: 1.2rem;
  margin-bottom: 8px;
}

.pedido__total strong {
  font-size: 1.5rem;
}
</style>
