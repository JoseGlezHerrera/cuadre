<script setup lang="ts">
import type { IconName } from "../icons";
import Icon from "./Icon.vue";

defineProps<{ icon: IconName; title: string }>();
</script>

<template>
  <section class="empty">
    <div class="badge" aria-hidden="true"><Icon :name="icon" :size="28" /></div>
    <h2>{{ title }}</h2>
    <div class="text muted"><slot /></div>
    <div v-if="$slots.actions" class="actions"><slot name="actions" /></div>
  </section>
</template>

<style scoped>
.empty {
  display: grid;
  justify-items: center;
  gap: 10px;
  padding: 32px 20px;
  text-align: center;
}
.badge {
  display: grid;
  place-items: center;
  width: 64px;
  height: 64px;
  border-radius: 50%;
  background: var(--primary-soft);
  color: var(--primary);
}
.text {
  max-width: 34ch;
}
.actions {
  display: grid;
  gap: 8px;
  width: min(320px, 100%);
  margin-top: 8px;
}
</style>
