<template>
  <div v-if="producto && paso" class="armado">
    <div class="armado__encabezado">
      <v-btn icon="mdi-arrow-left" variant="tonal" size="large" :aria-label="estado.paso === 0 ? 'Cancelar producto' : 'Paso anterior'" @click="atras" />
      <div class="armado__titulo">
        <div class="armado__nombre">{{ producto.nombre }}<span v-if="descrito?.variante"> · {{ descrito.variante }}</span></div>
        <div class="armado__progreso">
          <span v-for="(item, indice) in pasos" :key="indice" class="punto" :class="{ 'punto--activo': indice === estado.paso, 'punto--hecho': indice < estado.paso }" />
          <span class="ml-2">Paso {{ estado.paso + 1 }} de {{ pasos.length }}</span>
        </div>
      </div>
      <v-btn icon="mdi-close" variant="text" size="large" aria-label="Cancelar producto" @click="cancelarArmado" />
    </div>

          <div :key="estado.paso" class="armado__cuerpo paso-entra">
        <!-- Tamano -->
        <template v-if="paso.tipo === 'VARIANTE'">
          <div class="armado__pregunta">¿Qué tamaño?</div>
          <div class="opciones">
            <button
              v-for="variante in producto.variantes"
              :key="variante.idVariante"
              type="button"
              class="opcion opcion--grande"
              :class="{ 'opcion--elegida': estado.armado.idVariante === variante.idVariante }"
              @click="elegirVariante(variante.idVariante)"
            >
              <span class="opcion__nombre">{{ variante.nombreCorto }}</span>
              <span class="opcion__precio">{{ moneda(variante.precio) }}</span>
            </button>
          </div>
        </template>

        <!-- Opciones a elegir -->
        <template v-else-if="paso.tipo === 'SELECCION'">
          <div class="armado__pregunta">
            {{ paso.nombre }}
            <v-chip :color="info.valido ? 'success' : 'primary'" variant="tonal" class="ml-2">{{ info.n }} de {{ info.regla.incluidas }}</v-chip>
          </div>
          <div class="armado__ayuda">
            {{ info.regla.minimo === info.regla.incluidas ? `Elige ${info.regla.incluidas}` : `Elige hasta ${info.regla.incluidas}${info.regla.minimo ? ` (mínimo ${info.regla.minimo})` : ''}` }}.
            <span v-if="info.n >= info.regla.incluidas && hayAdiciones"> Para más, agrégalo en Adiciones.</span>
          </div>
          <v-alert v-if="info.excede" type="warning" variant="tonal" density="compact" class="mb-3">{{ info.mensaje }}</v-alert>
          <div class="opciones">
            <div
              v-for="opcion in paso.opciones"
              :key="opcion.idOpcion"
              class="opcion"
              :class="{ 'opcion--elegida': veces(paso, opcion.idOpcion) > 0, 'opcion--bloqueada': !veces(paso, opcion.idOpcion) && info.n >= info.regla.incluidas && info.regla.incluidas > 1 }"
              role="button"
              tabindex="0"
              @click="alternarOpcion(paso, opcion.idOpcion)"
            >
              <v-icon v-if="veces(paso, opcion.idOpcion)" icon="mdi-check-circle" class="opcion__marca" />
              <span class="opcion__nombre">{{ opcion.nombre }}</span>
              <div v-if="paso.permiteRepetir && veces(paso, opcion.idOpcion)" class="opcion__contador" @click.stop>
                <v-btn icon="mdi-minus" size="small" variant="tonal" :aria-label="`Menos ${opcion.nombre}`" @click="cambiarOpcion(paso, opcion.idOpcion, -1)" />
                <span>{{ veces(paso, opcion.idOpcion) }}</span>
                <v-btn icon="mdi-plus" size="small" variant="tonal" :disabled="info.n >= info.regla.incluidas" :aria-label="`Más ${opcion.nombre}`" @click="cambiarOpcion(paso, opcion.idOpcion, 1)" />
              </div>
            </div>
          </div>
        </template>

        <!-- Receta base -->
        <template v-else-if="paso.tipo === 'RECETA'">
          <div class="armado__pregunta">Ingredientes</div>
          <div class="armado__ayuda">Toca lo que el cliente no quiere.</div>
          <div class="opciones">
            <button
              v-for="ingrediente in paso.ingredientes"
              :key="ingrediente.idOpcion"
              type="button"
              class="opcion"
              :class="{ 'opcion--quitada': quitado(ingrediente.idOpcion), 'opcion--fija': !ingrediente.removible }"
              :disabled="!ingrediente.removible"
              @click="alternarIngrediente(ingrediente.idOpcion)"
            >
              <v-icon :icon="!ingrediente.removible ? 'mdi-lock-outline' : quitado(ingrediente.idOpcion) ? 'mdi-close-circle' : 'mdi-check-circle-outline'" class="opcion__marca" />
              <span class="opcion__nombre">{{ quitado(ingrediente.idOpcion) ? `Sin ${ingrediente.nombre.toLowerCase()}` : ingrediente.nombre }}</span>
            </button>
          </div>
        </template>

        <!-- Adiciones -->
        <template v-else-if="paso.tipo === 'ADICIONES'">
          <div class="armado__pregunta">¿Alguna adición?</div>
          <div class="armado__ayuda">Se cobran aparte. Puedes seguir sin adiciones.</div>
          <v-chip-group v-if="paso.grupos.length > 1" v-model="grupoAdiciones" mandatory color="primary" class="mb-2">
            <v-chip v-for="(grupo, indice) in paso.grupos" :key="grupo.idGrupoOpciones" :value="indice" size="large" filter>{{ grupo.nombre }}</v-chip>
          </v-chip-group>
          <div class="opciones">
            <div
              v-for="opcion in paso.grupos[grupoAdiciones]?.opciones || []"
              :key="opcion.idOpcion"
              class="opcion"
              :class="{ 'opcion--elegida': cantidadAdicion(opcion.idOpcion) > 0 }"
              role="button"
              tabindex="0"
              @click="cambiarAdicion(opcion.idOpcion, cantidadAdicion(opcion.idOpcion) ? 0 : 1)"
            >
              <span class="opcion__nombre">{{ opcion.nombre }}</span>
              <span class="opcion__precio">+ {{ moneda(opcion.precio) }}</span>
              <div v-if="cantidadAdicion(opcion.idOpcion)" class="opcion__contador" @click.stop>
                <v-btn icon="mdi-minus" size="small" variant="tonal" :aria-label="`Menos ${opcion.nombre}`" @click="cambiarAdicion(opcion.idOpcion, -1)" />
                <span>{{ cantidadAdicion(opcion.idOpcion) }}</span>
                <v-btn icon="mdi-plus" size="small" variant="tonal" :aria-label="`Más ${opcion.nombre}`" @click="cambiarAdicion(opcion.idOpcion, 1)" />
              </div>
            </div>
          </div>
        </template>

        <!-- Confirmar -->
        <template v-else-if="paso.tipo === 'CONFIRMAR'">
          <div class="armado__pregunta">Confirmar</div>
          <v-list class="resumen" density="comfortable">
            <v-list-item
              v-for="linea in lineasResumen"
              :key="linea.indice"
              :title="linea.titulo"
              :subtitle="linea.valor"
              :base-color="linea.problema ? 'warning' : undefined"
              :prepend-icon="linea.problema ? 'mdi-alert' : undefined"
              append-icon="mdi-pencil"
              class="fila-tactil"
              @click="irAPaso(linea.indice)"
            />
          </v-list>
          <div class="confirmar__fila">
            <span class="confirmar__etiqueta">Cantidad</span>
            <v-btn icon="mdi-minus" variant="tonal" size="48" :disabled="estado.armado.cantidad <= 1" aria-label="Menos" @click="estado.armado.cantidad -= 1" />
            <span class="confirmar__cantidad">{{ estado.armado.cantidad }}</span>
            <v-btn icon="mdi-plus" variant="tonal" size="48" :disabled="estado.armado.cantidad >= 99" aria-label="Más" @click="estado.armado.cantidad += 1" />
          </div>
          <v-text-field v-model="estado.armado.nota" label="Nota (opcional)" counter="200" maxlength="200" prepend-inner-icon="mdi-note-text-outline" class="mt-3" />
        </template>
      </div>

    <div class="armado__pie">
      <div class="armado__precio">
        <div class="armado__total">{{ moneda(descrito?.total) }}</div>
        <div v-if="estado.armado.cantidad > 1" class="armado__unitario">{{ estado.armado.cantidad }} × {{ moneda(descrito?.precioUnitario) }}</div>
      </div>
      <v-btn
        v-if="paso.tipo !== 'CONFIRMAR'"
        color="primary"
        size="x-large"
        :disabled="!info.valido"
        append-icon="mdi-chevron-right"
        @click="siguiente"
      >
        {{ paso.tipo === 'ADICIONES' && !estado.armado.adiciones.length ? 'Sin adiciones' : 'Siguiente' }}
      </v-btn>
      <v-btn v-else color="success" size="x-large" :disabled="!info.valido" prepend-icon="mdi-cart-plus" @click="confirmar">
        {{ estado.armado.clave ? 'Guardar cambios' : 'Agregar al pedido' }}
      </v-btn>
    </div>
    <div v-if="paso.tipo !== 'CONFIRMAR' && !info.valido && info.mensaje && !info.excede" class="armado__aviso">{{ info.mensaje }}</div>
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import { moneda } from '../menu/menu.js';
import { usePedidoGuiado } from '../../pedido/pedidoGuiado.js';

const emit = defineEmits(['confirmado']);
const {
  estado, productoArmado: producto, pasos, pasoActual: paso, armadoDescrito: descrito, estadoPaso, reglaDe, opcionesElegidas,
  siguiente, atras, irAPaso, elegirVariante, alternarOpcion, cambiarOpcion, alternarIngrediente, cambiarAdicion, confirmarArmado, cancelarArmado
} = usePedidoGuiado();

const grupoAdiciones = ref(0);
const info = computed(() => estadoPaso(paso.value));
const hayAdiciones = computed(() => pasos.value.some((item) => item.tipo === 'ADICIONES'));

watch(() => estado.paso, () => { grupoAdiciones.value = 0; });

function veces(pasoSeleccion, idOpcion) {
  return opcionesElegidas(pasoSeleccion.idGrupoOpciones).filter((id) => id === idOpcion).length;
}

function quitado(idOpcion) {
  return estado.armado.sinIngredientes.includes(idOpcion);
}

function cantidadAdicion(idOpcion) {
  return estado.armado.adiciones.find((adicion) => adicion.idOpcion === idOpcion)?.cantidad || 0;
}

// Lineas del resumen de Confirmar: una por paso; tocar una vuelve a ese paso (RF-07).
const lineasResumen = computed(() => pasos.value.slice(0, -1).map((item, indice) => {
  const estadoItem = estadoPaso(item);
  if (item.tipo === 'VARIANTE') {
    const variante = producto.value.variantes.find((registro) => registro.idVariante === estado.armado.idVariante);
    return { indice, titulo: 'Tamaño', valor: variante ? `${variante.nombreCorto} · ${moneda(variante.precio)}` : 'Sin elegir', problema: !estadoItem.valido };
  }
  if (item.tipo === 'SELECCION') {
    const nombres = [...new Set(opcionesElegidas(item.idGrupoOpciones))].map((idOpcion) => {
      const opcion = item.opciones.find((registro) => registro.idOpcion === idOpcion);
      const n = opcionesElegidas(item.idGrupoOpciones).filter((id) => id === idOpcion).length;
      return opcion ? `${opcion.nombre}${n > 1 ? ` ×${n}` : ''}` : 'Opción no disponible';
    });
    return { indice, titulo: item.nombre, valor: estadoItem.valido ? (nombres.join(', ') || 'Ninguna') : `${nombres.join(', ') || 'Ninguna'} — ${estadoItem.mensaje}`, problema: !estadoItem.valido };
  }
  if (item.tipo === 'RECETA') {
    const quitados = item.ingredientes.filter((ingrediente) => quitado(ingrediente.idOpcion)).map((ingrediente) => ingrediente.nombre.toLowerCase());
    return { indice, titulo: 'Ingredientes', valor: quitados.length ? `Sin ${quitados.join(', ')}` : 'Completo' };
  }
  const opciones = item.grupos.flatMap((grupo) => grupo.opciones);
  const adiciones = estado.armado.adiciones.map((adicion) => {
    const opcion = opciones.find((registro) => registro.idOpcion === adicion.idOpcion);
    return opcion ? `${opcion.nombre}${adicion.cantidad > 1 ? ` ×${adicion.cantidad}` : ''}` : 'No disponible';
  });
  return { indice, titulo: 'Adiciones', valor: adiciones.join(', ') || 'Ninguna' };
}));

function confirmar() {
  if (confirmarArmado()) emit('confirmado');
}

defineExpose({ reglaDe });
</script>

<style scoped>
.armado {
  display: flex;
  flex-direction: column;
  min-height: 100%;
}

.armado__encabezado {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 12px;
}

.armado__titulo {
  flex: 1;
  min-width: 0;
}

.armado__nombre {
  font-size: 1.2rem;
  font-weight: 700;
  overflow-wrap: anywhere;
}

.armado__progreso {
  display: flex;
  align-items: center;
  gap: 4px;
  color: #667085;
  font-size: 0.85rem;
}

.punto {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: #d0d5dd;
}

.punto--hecho {
  background: #98a2b3;
}

.punto--activo {
  background: rgb(var(--v-theme-primary));
  width: 22px;
  border-radius: 6px;
}

.armado__cuerpo {
  flex: 1;
}

/* Entrada corta de cada paso (design §5.3). Es solo una animacion: si no corre (pestana en segundo
   plano, equipo lento), el paso igual se muestra, nunca queda en blanco esperando una transicion. */
.paso-entra {
  animation: paso-entra 0.12s ease-out;
}

@keyframes paso-entra {
  from {
    opacity: 0.4;
    transform: translateX(12px);
  }
}

.armado__pregunta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  font-size: 1.3rem;
  font-weight: 700;
  margin-bottom: 4px;
}

.armado__ayuda {
  color: #667085;
  margin-bottom: 12px;
}

.opciones {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
  gap: 10px;
}

.opcion {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: center;
  gap: 4px;
  min-height: 72px;
  padding: 12px 14px;
  border-radius: 12px;
  border: 2px solid #e4e7ec;
  background: #fff;
  text-align: left;
  cursor: pointer;
  user-select: none;
}

.opcion--grande {
  min-height: 96px;
}

.opcion--elegida {
  border-color: rgb(var(--v-theme-primary));
  background: rgba(var(--v-theme-primary), 0.08);
}

.opcion--bloqueada {
  opacity: 0.45;
}

.opcion--quitada {
  border-color: rgb(var(--v-theme-error));
  background: rgba(var(--v-theme-error), 0.06);
}

.opcion--quitada .opcion__nombre {
  color: rgb(var(--v-theme-error));
}

.opcion--fija {
  cursor: default;
  opacity: 0.75;
}

.opcion__marca {
  position: absolute;
  top: 8px;
  right: 8px;
  color: rgb(var(--v-theme-primary));
}

.opcion--quitada .opcion__marca {
  color: rgb(var(--v-theme-error));
}

.opcion__nombre {
  font-weight: 650;
  font-size: 1.02rem;
  padding-right: 24px;
  overflow-wrap: anywhere;
}

.opcion__precio {
  color: #475467;
  font-weight: 600;
}

.opcion__contador {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 4px;
  font-weight: 700;
}

.resumen {
  border: 1px solid #e4e7ec;
  border-radius: 12px;
  padding: 0;
}

.confirmar__fila {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 16px;
}

.confirmar__etiqueta {
  font-weight: 600;
  min-width: 80px;
}

.confirmar__cantidad {
  min-width: 32px;
  text-align: center;
  font-size: 1.4rem;
  font-weight: 700;
}

.armado__pie {
  position: sticky;
  bottom: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 16px;
  padding: 12px 0;
  background: rgb(var(--v-theme-background));
  border-top: 1px solid #e4e7ec;
}

.armado__total {
  font-size: 1.4rem;
  font-weight: 800;
}

.armado__unitario {
  color: #667085;
  font-size: 0.85rem;
}

.armado__aviso {
  color: #667085;
  text-align: right;
  font-size: 0.9rem;
}
</style>
