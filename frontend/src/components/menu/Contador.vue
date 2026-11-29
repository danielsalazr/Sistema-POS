<template>
  <div class="contador">
    <span v-if="etiqueta" class="contador__etiqueta">{{ etiqueta }}</span>
    <v-btn icon="mdi-minus" variant="tonal" size="48" :disabled="modelValue <= min" :aria-label="`Menos ${etiqueta}`" @click="emit('update:modelValue', modelValue - 1)" />
    <span class="contador__valor">{{ modelValue }}</span>
    <v-btn icon="mdi-plus" variant="tonal" size="48" :disabled="modelValue >= max" :aria-label="`Más ${etiqueta}`" @click="emit('update:modelValue', modelValue + 1)" />
  </div>
</template>

<script setup>
defineProps({
  modelValue: { type: Number, required: true },
  min: { type: Number, default: 0 },
  max: { type: Number, default: 20 },
  etiqueta: { type: String, default: '' }
});
const emit = defineEmits(['update:modelValue']);
</script>

<style scoped>
.contador {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.contador__etiqueta {
  min-width: 64px;
  color: #475467;
}

.contador__valor {
  min-width: 28px;
  text-align: center;
  font-size: 1.15rem;
  font-weight: 650;
}
</style>
