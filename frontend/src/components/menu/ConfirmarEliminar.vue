<template>
  <v-dialog :model-value="modelValue" max-width="460" :fullscreen="$vuetify.display.xs" @update:model-value="emit('update:modelValue', $event)">
    <v-card>
      <v-card-title>{{ enUso ? 'No se puede eliminar' : 'Eliminar' }}</v-card-title>
      <v-card-text>
        <template v-if="enUso">
          "{{ nombre }}" está en uso ({{ enUso }}). Puedes desactivarlo: deja de ofrecerse, pero se conserva su configuración.
        </template>
        <template v-else>¿Eliminar "{{ nombre }}"? Esta acción no se puede deshacer.</template>
      </v-card-text>
      <v-card-actions>
        <v-spacer />
        <v-btn size="large" variant="text" @click="emit('update:modelValue', false)">Cancelar</v-btn>
        <v-btn v-if="enUso && puedeDesactivar" size="large" color="primary" @click="emit('desactivar')">Desactivar</v-btn>
        <v-btn v-if="!enUso" size="large" color="error" :loading="cargando" @click="emit('eliminar')">Eliminar</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script setup>
defineProps({
  modelValue: { type: Boolean, default: false },
  nombre: { type: String, default: '' },
  enUso: { type: String, default: '' },
  puedeDesactivar: { type: Boolean, default: true },
  cargando: { type: Boolean, default: false }
});
const emit = defineEmits(['update:modelValue', 'eliminar', 'desactivar']);
</script>
