<template>
  <section class="page toma" :class="{ 'toma--con-barra': !lateral }">
    <div class="toma__encabezado">
      <div class="page-title">{{ estado.idVentaEditando ? `Editando pedido #${estado.idVentaEditando}` : 'Tomar pedido' }}</div>
      <v-spacer />
      <v-btn variant="tonal" size="large" prepend-icon="mdi-cancel" @click="dialogoAgotados = true">Agotados</v-btn>
      <v-btn variant="text" size="large" icon="mdi-refresh" :loading="estado.cargandoCarta" aria-label="Actualizar menú" @click="cargarCarta" />
    </div>

    <v-alert v-if="aviso" type="warning" variant="tonal" density="compact" closable class="mb-3" @click:close="aviso = ''">{{ aviso }}</v-alert>

    <div class="toma__cuerpo">
      <div class="toma__principal">
        <v-alert v-if="estado.errorCarta" type="error" class="mb-3">
          No se pudo cargar el menú: {{ estado.errorCarta }}
          <template #append><v-btn variant="text" @click="cargarCarta">Reintentar</v-btn></template>
        </v-alert>
        <div v-else-if="estado.cargandoCarta && !estado.carta" class="tarjetas-carga">
          <v-skeleton-loader v-for="n in 6" :key="n" type="image" height="112" />
        </div>
        <div v-else-if="estado.carta && !estado.carta.categorias.length" class="toma__vacio">
          <v-icon icon="mdi-silverware-fork-knife" size="48" />
          <div>Aún no hay productos en el menú.</div>
          <v-btn color="primary" variant="tonal" to="/menu">Configurar el menú</v-btn>
        </div>
        <ArmadoProducto v-else-if="estado.armado" @confirmado="alConfirmar" />
        <MenuCategorias v-else-if="estado.carta" ref="menu" @producto="alElegirProducto" />
      </div>

      <aside v-if="lateral" class="toma__lateral">
        <PedidoEnCurso @editar="editar" @cobrar="dialogoCobro = true" @vaciado="alVaciar" />
      </aside>
    </div>

    <!-- Celular y tablet vertical: barra inferior con el total (RF-08). -->
    <div v-if="!lateral" class="toma__barra" role="button" tabindex="0" @click="hojaPedido = true">
      <v-badge :content="cantidadProductos" :model-value="cantidadProductos > 0" color="primary">
        <v-icon icon="mdi-cart" size="28" />
      </v-badge>
      <div class="toma__barra-texto">{{ cantidadProductos ? 'Ver pedido' : 'Pedido vacío' }}</div>
      <div class="toma__barra-total">{{ moneda(total) }}</div>
      <v-btn color="primary" size="large" :disabled="!cantidadProductos || hayProblemas" @click.stop="dialogoCobro = true">
        {{ estado.idVentaEditando ? 'Guardar' : 'Cobrar' }}
      </v-btn>
    </div>
    <v-bottom-sheet v-if="!lateral" v-model="hojaPedido" inset>
      <v-card class="toma__hoja">
        <PedidoEnCurso @editar="editar" @cobrar="hojaPedido = false; dialogoCobro = true" @vaciado="alVaciar" />
      </v-card>
    </v-bottom-sheet>

    <CobroPedido v-model="dialogoCobro" @registrado="alRegistrar" @desactualizado="alDesactualizar" />
    <PedidoRegistrado :venta="registrado" :editado="registradoEditado" @nuevo="nuevoPedido" />

    <v-dialog v-model="dialogoAgotados" fullscreen>
      <v-card>
        <v-toolbar color="surface" density="comfortable">
          <v-btn icon="mdi-close" aria-label="Cerrar" @click="dialogoAgotados = false" />
          <v-toolbar-title>Agotados</v-toolbar-title>
        </v-toolbar>
        <v-card-text><AgotadosPanel /></v-card-text>
      </v-card>
    </v-dialog>

    <v-snackbar v-model="snackbar" :timeout="1800" color="success" location="top">{{ mensajeSnackbar }}</v-snackbar>
  </section>
</template>

<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useDisplay } from 'vuetify';
import AgotadosPanel from '../components/menu/AgotadosPanel.vue';
import { moneda } from '../components/menu/menu.js';
import '../components/menu/menu.css';
import ArmadoProducto from '../components/pedido/ArmadoProducto.vue';
import CobroPedido from '../components/pedido/CobroPedido.vue';
import MenuCategorias from '../components/pedido/MenuCategorias.vue';
import PedidoEnCurso from '../components/pedido/PedidoEnCurso.vue';
import PedidoRegistrado from '../components/pedido/PedidoRegistrado.vue';
import { usePedidoGuiado } from '../pedido/pedidoGuiado.js';

const route = useRoute();
const router = useRouter();
const display = useDisplay();
const {
  estado, total, cantidadProductos, hayProblemas, cargarCarta, iniciarProducto, editarItem, vaciarPedido, cargarVentaParaEditar, restaurar
} = usePedidoGuiado();

const lateral = computed(() => display.mdAndUp.value);
const menu = ref(null);
const hojaPedido = ref(false);
const dialogoCobro = ref(false);
const dialogoAgotados = ref(false);
const registrado = ref(null);
const registradoEditado = ref(false);
const aviso = ref('');
const snackbar = ref(false);
const mensajeSnackbar = ref('');

function avisar(texto) {
  mensajeSnackbar.value = texto;
  snackbar.value = true;
}

function alElegirProducto(producto) {
  if (iniciarProducto(producto) === 'agregado') avisar(`Agregado: ${producto.nombre}`);
}

function alConfirmar() {
  avisar('Agregado al pedido');
}

function editar(clave) {
  hojaPedido.value = false;
  if (!editarItem(clave)) aviso.value = 'Ese producto ya no está en el menú: quítalo del pedido o actualiza el menú.';
}

function alVaciar() {
  hojaPedido.value = false;
  if (route.query.venta) router.replace({ query: {} });
}

function alRegistrar(venta) {
  dialogoCobro.value = false;
  registradoEditado.value = Boolean(estado.idVentaEditando);
  registrado.value = venta;
  vaciarPedido();
}

function alDesactualizar(mensaje) {
  dialogoCobro.value = false;
  aviso.value = `${mensaje} El menú se actualizó.`;
  if (!lateral.value) hojaPedido.value = true;
}

function nuevoPedido() {
  registrado.value = null;
  menu.value?.volver();
  if (route.query.venta) router.replace({ query: {} });
  cargarCarta();
}

async function abrirVentaDeRuta() {
  const idVenta = Number(route.query.venta);
  if (!idVenta || estado.idVentaEditando === idVenta) return;
  try {
    await cargarVentaParaEditar(idVenta);
  } catch (err) {
    aviso.value = err.message;
  }
}

watch(dialogoAgotados, (abierto) => {
  if (!abierto) cargarCarta();
});
watch(() => route.query.venta, abrirVentaDeRuta);

onMounted(async () => {
  restaurar();
  await cargarCarta();
  await abrirVentaDeRuta();
});
</script>

<style scoped>
.toma {
  display: flex;
  flex-direction: column;
}

.toma--con-barra {
  padding-bottom: 96px;
}

.toma__encabezado {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 12px;
}

.toma__cuerpo {
  display: flex;
  gap: 16px;
  align-items: flex-start;
}

.toma__principal {
  flex: 1;
  min-width: 0;
}

.toma__lateral {
  position: sticky;
  top: 72px;
  width: 360px;
  flex-shrink: 0;
  height: calc(100vh - 110px);
  padding: 12px;
  border: 1px solid #e4e7ec;
  border-radius: 14px;
  background: #f9fafb;
}

.toma__vacio {
  display: grid;
  justify-items: center;
  gap: 12px;
  padding: 48px 16px;
  color: #667085;
  text-align: center;
}

.tarjetas-carga {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  gap: 12px;
}

.toma__barra {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 5;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 16px calc(12px + env(safe-area-inset-bottom));
  background: #fff;
  border-top: 1px solid #e4e7ec;
  box-shadow: 0 -4px 12px rgba(16, 24, 40, 0.08);
  cursor: pointer;
}

.toma__barra-texto {
  flex: 1;
  font-weight: 600;
}

.toma__barra-total {
  font-size: 1.2rem;
  font-weight: 800;
}

.toma__hoja {
  height: 80vh;
  padding: 12px;
}
</style>
