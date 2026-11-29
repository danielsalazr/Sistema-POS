<template>
  <div>
    <v-progress-linear v-if="cargando" indeterminate color="primary" class="mb-2" />
    <v-alert v-if="error" type="error" density="compact" class="mb-2">{{ error }}</v-alert>
    <v-alert v-else-if="!cargando && !producto" type="info" variant="tonal" density="compact">
      Este producto todavía no se ofrece en la toma de pedido: revisa que esté activo, que su categoría esté activa y que todos los tamaños tengan producto.
    </v-alert>

    <template v-if="producto">
      <div v-if="producto.variantes.length > 1" class="mb-3">
        <div class="menu-etiqueta">Ver como</div>
        <v-chip-group v-model="idVariante" mandatory color="primary">
          <v-chip v-for="variante in producto.variantes" :key="variante.idVariante" :value="variante.idVariante" size="large" filter>
            {{ variante.nombreCorto }}
          </v-chip>
        </v-chip-group>
      </div>

      <div v-if="producto.simple" class="menu-ayuda">Se agrega al pedido con un toque, sin pasos ({{ moneda(producto.precioDesde) }}).</div>

      <ol class="pasos">
        <li v-for="(paso, indice) in producto.pasos" :key="indice" class="paso">
          <div class="paso__numero">Paso {{ indice + 1 }} de {{ producto.pasos.length + 1 }}</div>
          <template v-if="paso.tipo === 'VARIANTE'">
            <div class="paso__titulo">Tamaño</div>
            <div class="chips-opciones">
              <v-chip v-for="variante in producto.variantes" :key="variante.idVariante" :class="{ tachado: variante.agotado }" variant="outlined">
                {{ variante.nombreCorto }} · {{ moneda(variante.precio) }}
              </v-chip>
            </div>
          </template>
          <template v-else-if="paso.tipo === 'SELECCION'">
            <div class="paso__titulo">{{ paso.nombre }} · elige {{ textoRegla(paso) }}</div>
            <div class="chips-opciones">
              <v-chip v-for="opcion in paso.opciones" :key="opcion.idOpcion" :class="{ tachado: opcion.agotado }" variant="outlined">{{ opcion.nombre }}</v-chip>
            </div>
          </template>
          <template v-else-if="paso.tipo === 'RECETA'">
            <div class="paso__titulo">Ingredientes · toca para quitar</div>
            <div class="chips-opciones">
              <v-chip
                v-for="ingrediente in paso.ingredientes"
                :key="ingrediente.idOpcion"
                :prepend-icon="ingrediente.removible ? 'mdi-close-circle-outline' : 'mdi-lock-outline'"
                :class="{ tachado: ingrediente.agotado }"
                variant="outlined"
              >
                {{ ingrediente.nombre }}
              </v-chip>
            </div>
          </template>
          <template v-else-if="paso.tipo === 'ADICIONES'">
            <div class="paso__titulo">Adiciones (se cobran aparte)</div>
            <div v-for="grupo in paso.grupos" :key="grupo.idGrupoOpciones" class="mb-2">
              <div class="menu-ayuda">{{ grupo.nombre }}</div>
              <div class="chips-opciones">
                <v-chip v-for="opcion in grupo.opciones" :key="opcion.idOpcion" :class="{ tachado: opcion.agotado }" variant="outlined">
                  + {{ opcion.nombre }} {{ moneda(opcion.precio) }}
                </v-chip>
              </div>
            </div>
          </template>
        </li>
        <li v-if="!producto.simple" class="paso">
          <div class="paso__numero">Paso {{ producto.pasos.length + 1 }} de {{ producto.pasos.length + 1 }}</div>
          <div class="paso__titulo">Confirmar y agregar al pedido</div>
        </li>
      </ol>
      <div class="menu-ayuda">Lo tachado está agotado y no se ofrece mientras lo esté.</div>
    </template>
  </div>
</template>

<script setup>
import { onMounted, ref, watch } from 'vue';
import { api } from '../../api.js';
import { moneda } from './menu.js';

const props = defineProps({
  idProductoMenu: { type: Number, required: true },
  version: { type: Number, default: 0 }
});

const producto = ref(null);
const idVariante = ref(null);
const cargando = ref(false);
const error = ref('');

async function cargar() {
  cargando.value = true;
  error.value = '';
  try {
    const carta = await api.get('/menu/carta?incluirAgotados=1');
    producto.value = carta.categorias.flatMap((categoria) => categoria.productos)
      .find((item) => item.idProductoMenu === props.idProductoMenu) || null;
    if (producto.value && !producto.value.variantes.some((variante) => variante.idVariante === idVariante.value)) {
      idVariante.value = producto.value.variantes[0]?.idVariante ?? null;
    }
  } catch (err) {
    error.value = err.message;
  } finally {
    cargando.value = false;
  }
}

function textoRegla(paso) {
  const regla = paso.reglas[idVariante.value] || Object.values(paso.reglas)[0];
  if (!regla) return '';
  return regla.minimo === regla.incluidas ? `${regla.incluidas}` : `hasta ${regla.incluidas} (mínimo ${regla.minimo})`;
}

watch(() => [props.idProductoMenu, props.version], cargar);
onMounted(cargar);
</script>

<style scoped>
.pasos {
  list-style: none;
  padding: 0;
  margin: 0 0 8px;
  display: grid;
  gap: 10px;
}

.paso {
  border: 1px solid #e4e7ec;
  border-radius: 10px;
  padding: 10px 12px;
}

.paso__numero {
  font-size: 0.78rem;
  color: #667085;
}

.paso__titulo {
  font-weight: 650;
  margin: 2px 0 6px;
}

.tachado {
  text-decoration: line-through;
  opacity: 0.55;
}
</style>
