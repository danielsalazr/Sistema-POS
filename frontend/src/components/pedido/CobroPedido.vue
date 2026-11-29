<template>
  <v-dialog :model-value="modelValue" max-width="720" :fullscreen="$vuetify.display.smAndDown" scrollable persistent @update:model-value="emit('update:modelValue', $event)">
    <v-card>
      <v-toolbar color="surface" density="comfortable" class="cobro__barra">
        <v-btn icon="mdi-arrow-left" aria-label="Volver al pedido" :disabled="registrando" @click="emit('update:modelValue', false)" />
        <v-toolbar-title>{{ editando ? `Guardar pedido #${estado.idVentaEditando}` : 'Cobrar pedido' }}</v-toolbar-title>
      </v-toolbar>

      <v-card-text class="cobro__cuerpo">
        <v-alert v-if="error" type="error" density="compact" class="mb-3">{{ error }}</v-alert>

        <div class="cobro__seccion">Pedido</div>
        <div v-for="item in itemsDescritos" :key="item.clave" class="cobro__item">
          <div class="cobro__item-texto">
            <div class="font-weight-bold">{{ item.entrada.cantidad }} × {{ item.nombre }}<span v-if="item.variante"> · {{ item.variante }}</span></div>
            <div v-if="item.resumen" class="cobro__detalle">{{ item.resumen }}</div>
            <div v-if="item.entrada.nota" class="cobro__detalle">Nota: {{ item.entrada.nota }}</div>
          </div>
          <div class="font-weight-bold">{{ moneda(item.total) }}</div>
        </div>
        <div class="cobro__total">
          <span>Total</span><strong>{{ moneda(total) }}</strong>
        </div>

        <div class="cobro__seccion">Cliente</div>
        <v-autocomplete
          v-model="idCliente"
          :items="clientes"
          item-title="nombreCompleto"
          item-value="idCliente"
          label="Cliente"
          prepend-inner-icon="mdi-account"
          hide-details
          class="mb-3"
        />
        <v-text-field
          v-model="estado.nombreLlamado"
          label="Nombre para llamar (opcional)"
          prepend-inner-icon="mdi-bullhorn-outline"
          maxlength="40"
          hint="Se muestra en cocina junto al número de pedido"
          persistent-hint
        />

        <template v-if="editando">
          <div class="cobro__seccion">Pagos registrados</div>
          <div v-if="!estado.ventaEditando?.pagos?.length" class="cobro__detalle">Sin pagos.</div>
          <div v-for="pago in estado.ventaEditando?.pagos || []" :key="pago.idPagoVenta" class="cobro__pago-fijo">
            <span>{{ pago.medioPago }}</span><span>{{ moneda(pago.monto) }}</span>
          </div>
          <div class="cobro__resumen-pago">
            <span>Pagado {{ moneda(pagadoAntes) }}</span>
            <strong :class="{ 'text-error': total < pagadoAntes }">{{ total < pagadoAntes ? `Excede en ${moneda(pagadoAntes - total)}` : `Saldo ${moneda(total - pagadoAntes)}` }}</strong>
          </div>
          <div class="cobro__detalle">Los pagos se registran o ajustan desde Ventas.</div>
        </template>

        <template v-else>
          <div class="cobro__seccion d-flex align-center">
            Pago
            <v-spacer />
            <v-switch v-model="conPago" color="primary" density="compact" hide-details :label="conPago ? 'Registrar pago' : 'Sin pago (paga después)'" class="flex-grow-0" />
          </div>
          <template v-if="conPago">
            <div v-for="(pago, indice) in pagos" :key="indice" class="cobro__pago">
              <v-select v-model="pago.idMedioPago" :items="medios" item-title="nombre" item-value="idMedioPago" label="Medio" hide-details class="cobro__medio" />
              <v-text-field v-model.number="pago.monto" label="Monto" type="number" inputmode="numeric" prefix="$" hide-details class="cobro__monto" />
              <v-btn icon="mdi-delete-outline" variant="text" color="error" :disabled="pagos.length === 1" aria-label="Quitar medio de pago" @click="pagos.splice(indice, 1)" />
            </div>
            <div class="d-flex flex-wrap ga-2 mt-2">
              <v-btn variant="tonal" prepend-icon="mdi-plus" @click="agregarPago">Otro medio</v-btn>
              <v-btn v-if="pagos.length === 1" variant="tonal" @click="pagos[0].monto = total">Valor exacto</v-btn>
            </div>
            <div class="cobro__resumen-pago">
              <span>Recibido {{ moneda(recibido) }}</span>
              <strong v-if="recibido > total">Cambio {{ moneda(recibido - total) }}</strong>
              <strong v-else-if="recibido < total" class="text-warning">Queda debiendo {{ moneda(total - recibido) }}</strong>
              <strong v-else class="text-success">Pago completo</strong>
            </div>
          </template>
        </template>
      </v-card-text>

      <v-card-actions class="cobro__acciones">
        <v-btn color="success" size="x-large" variant="flat" block :loading="registrando" :disabled="!puedeRegistrar" prepend-icon="mdi-check" @click="registrar">
          {{ editando ? 'Guardar cambios' : `Registrar pedido · ${moneda(total)}` }}
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import { api } from '../../api.js';
import { moneda } from '../menu/menu.js';
import { usePedidoGuiado } from '../../pedido/pedidoGuiado.js';

const props = defineProps({ modelValue: { type: Boolean, default: false } });
const emit = defineEmits(['update:modelValue', 'registrado', 'desactualizado']);
const { estado, itemsDescritos, total, hayProblemas, itemsParaServidor, marcarProblemas, cargarCarta } = usePedidoGuiado();

const clientes = ref([]);
const medios = ref([]);
const pagos = ref([]);
const conPago = ref(true);
const registrando = ref(false);
const error = ref('');

const editando = computed(() => Boolean(estado.idVentaEditando));
const idCliente = computed({ get: () => estado.idCliente, set: (valor) => { estado.idCliente = valor; } });
const recibido = computed(() => pagos.value.reduce((suma, pago) => suma + Number(pago.monto || 0), 0));
const pagadoAntes = computed(() => Number(estado.ventaEditando?.pago || 0));
const puedeRegistrar = computed(() => {
  if (registrando.value || !itemsDescritos.value.length || hayProblemas.value || !idCliente.value) return false;
  if (editando.value) return total.value >= pagadoAntes.value;
  return !conPago.value || pagos.value.every((pago) => pago.idMedioPago && Number(pago.monto) > 0);
});

function agregarPago() {
  const faltante = Math.max(total.value - recibido.value, 0);
  // Se propone el primer medio que no este ya en uso (p. ej. Efectivo + Nequi).
  const usados = new Set(pagos.value.map((pago) => pago.idMedioPago));
  const medio = medios.value.find((item) => !usados.has(item.idMedioPago)) || medios.value[0];
  pagos.value.push({ idMedioPago: medio?.idMedioPago || null, monto: faltante });
}

async function preparar() {
  error.value = '';
  try {
    const [listaClientes, listaMedios] = await Promise.all([api.get('/clientes'), api.get('/medios-pago')]);
    clientes.value = listaClientes;
    medios.value = listaMedios.filter((medio) => medio.activo);
    if (!estado.idCliente) {
      // Mostrador por defecto, con el mismo criterio que Ventas.
      estado.idCliente = (listaClientes.find((cliente) => cliente.idCliente === 1) || listaClientes[0])?.idCliente || null;
    }
  } catch (err) {
    error.value = err.message;
  }
  conPago.value = true;
  const efectivo = medios.value.find((medio) => /efectivo/i.test(medio.nombre)) || medios.value[0];
  pagos.value = [{ idMedioPago: efectivo?.idMedioPago || null, monto: total.value }];
}

async function registrar() {
  if (!puedeRegistrar.value) return;
  registrando.value = true;
  error.value = '';
  try {
    const cuerpo = { idCliente: idCliente.value, nombreLlamado: estado.nombreLlamado, items: itemsParaServidor() };
    const venta = editando.value
      ? await api.put(`/pedidos-guiados/${estado.idVentaEditando}`, cuerpo)
      : await api.post('/pedidos-guiados', {
        ...cuerpo,
        pagos: conPago.value ? pagos.value.map((pago) => ({ idMedioPago: pago.idMedioPago, monto: Number(pago.monto) })) : []
      });
    emit('registrado', venta);
  } catch (err) {
    if (err.code === 'CARTA_DESACTUALIZADA') {
      await cargarCarta();
      marcarProblemas(err.problemas);
      emit('desactualizado', err.message);
    } else {
      error.value = err.message;
    }
  } finally {
    registrando.value = false;
  }
}

watch(() => props.modelValue, (abierto) => {
  if (abierto) preparar();
});
</script>

<style scoped>
.cobro__barra {
  border-bottom: 1px solid #e4e7ec;
}

.cobro__cuerpo {
  padding-top: 12px;
}

.cobro__seccion {
  font-weight: 700;
  font-size: 1.05rem;
  margin: 16px 0 8px;
}

.cobro__item {
  display: flex;
  gap: 12px;
  justify-content: space-between;
  padding: 6px 0;
  border-bottom: 1px solid #f2f4f7;
}

.cobro__item-texto {
  min-width: 0;
  overflow-wrap: anywhere;
}

.cobro__detalle {
  color: #475467;
  font-size: 0.88rem;
}

.cobro__total {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  font-size: 1.2rem;
  padding-top: 8px;
}

.cobro__total strong {
  font-size: 1.6rem;
}

.cobro__pago {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}

.cobro__medio {
  flex: 1 1 150px;
}

.cobro__monto {
  flex: 1 1 120px;
}

.cobro__pago-fijo {
  display: flex;
  justify-content: space-between;
  padding: 4px 0;
}

.cobro__resumen-pago {
  display: flex;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 12px;
  font-size: 1.05rem;
}

.cobro__acciones {
  padding: 12px 16px 16px;
  border-top: 1px solid #e4e7ec;
}
</style>
