<template>
  <section class="page">
    <div class="page-header">
      <div>
        <div class="page-title">Menú</div>
        <div class="page-subtitle">Cómo se arma cada producto: tamaños, opciones incluidas, receta, adiciones y agotados.</div>
      </div>
    </div>

    <v-tabs v-model="pestana" color="primary" show-arrows class="mb-4">
      <v-tab value="productos" prepend-icon="mdi-silverware-fork-knife">Productos</v-tab>
      <v-tab value="opciones" prepend-icon="mdi-format-list-bulleted">Opciones</v-tab>
      <v-tab value="grupos" prepend-icon="mdi-group">Grupos</v-tab>
      <v-tab value="categorias" prepend-icon="mdi-view-grid-outline">Categorías</v-tab>
      <v-tab value="agotados" prepend-icon="mdi-cancel">Agotados</v-tab>
    </v-tabs>

    <!-- Cada pestana se monta al abrirla para que siempre muestre datos frescos. -->
    <ProductosMenuPanel v-if="pestana === 'productos'" />
    <OpcionesMenuPanel v-else-if="pestana === 'opciones'" />
    <GruposOpcionesPanel v-else-if="pestana === 'grupos'" />
    <CategoriasMenuPanel v-else-if="pestana === 'categorias'" />
    <AgotadosPanel v-else-if="pestana === 'agotados'" />
  </section>
</template>

<script setup>
import { ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import AgotadosPanel from '../components/menu/AgotadosPanel.vue';
import CategoriasMenuPanel from '../components/menu/CategoriasMenuPanel.vue';
import GruposOpcionesPanel from '../components/menu/GruposOpcionesPanel.vue';
import OpcionesMenuPanel from '../components/menu/OpcionesMenuPanel.vue';
import ProductosMenuPanel from '../components/menu/ProductosMenuPanel.vue';
import '../components/menu/menu.css';

const PESTANAS = ['productos', 'opciones', 'grupos', 'categorias', 'agotados'];
const route = useRoute();
const router = useRouter();
const pestana = ref(PESTANAS.includes(route.query.tab) ? route.query.tab : 'productos');

// La pestana se refleja en la URL (/menu?tab=agotados) para poder entrar directo a Agotados.
watch(pestana, (valor) => {
  if (route.query.tab !== valor) router.replace({ query: { ...route.query, tab: valor } });
});
watch(() => route.query.tab, (valor) => {
  if (PESTANAS.includes(valor) && valor !== pestana.value) pestana.value = valor;
});
</script>
