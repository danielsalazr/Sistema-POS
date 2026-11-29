<template>
  <v-dialog :model-value="Boolean(venta)" max-width="520" persistent :fullscreen="$vuetify.display.xs">
    <v-card v-if="venta" class="registrado">
      <v-icon icon="mdi-check-circle" color="success" size="72" />
      <div class="registrado__titulo">{{ editado ? 'Pedido actualizado' : 'Pedido registrado' }}</div>
      <div class="registrado__numero">#{{ venta.idVenta }}</div>
      <div v-if="venta.nombreLlamado" class="registrado__llamado">{{ venta.nombreLlamado }}</div>
      <div class="registrado__detalle">
        {{ moneda(venta.monto) }} · {{ estadoPago }}
        <div v-if="venta.cambio > 0" class="registrado__cambio">Cambio: {{ moneda(venta.cambio) }}</div>
      </div>
      <v-btn color="primary" size="x-large" block prepend-icon="mdi-plus" class="mt-4" @click="emit('nuevo')">
        Nuevo pedido<span v-if="segundos > 0" class="ml-1">({{ segundos }})</span>
      </v-btn>
    </v-card>
  </v-dialog>
</template>

<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { moneda } from '../menu/menu.js';

const props = defineProps({
  venta: { type: Object, default: null },
  editado: { type: Boolean, default: false },
  // Con cambio que entregar, la pantalla espera a que el vendedor toque "Nuevo pedido".
  segundosVuelta: { type: Number, default: 4 }
});
const emit = defineEmits(['nuevo']);
const segundos = ref(0);
let temporizador = null;

const estadoPago = computed(() => ({ PAGADA: 'Pagado', PARCIAL: 'Pago parcial', PENDIENTE: 'Pendiente de pago' })[props.venta?.estadoPago] || '');

function detener() {
  if (temporizador) clearInterval(temporizador);
  temporizador = null;
}

watch(() => props.venta, (venta) => {
  detener();
  if (!venta || venta.cambio > 0) {
    segundos.value = 0;
    return;
  }
  segundos.value = props.segundosVuelta;
  temporizador = setInterval(() => {
    segundos.value -= 1;
    if (segundos.value <= 0) {
      detener();
      emit('nuevo');
    }
  }, 1000);
});

onBeforeUnmount(detener);
</script>

<style scoped>
.registrado {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  padding: 32px 24px;
}

.registrado__titulo {
  font-size: 1.3rem;
  font-weight: 700;
  margin-top: 8px;
}

.registrado__numero {
  font-size: 4rem;
  font-weight: 800;
  line-height: 1.1;
}

.registrado__llamado {
  font-size: 1.6rem;
  font-weight: 700;
  color: rgb(var(--v-theme-primary));
}

.registrado__detalle {
  color: #475467;
  margin-top: 8px;
  font-size: 1.05rem;
}

.registrado__cambio {
  font-size: 1.5rem;
  font-weight: 800;
  color: rgb(var(--v-theme-success));
  margin-top: 4px;
}
</style>
