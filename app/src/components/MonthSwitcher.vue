<script setup lang="ts">
import { computed } from "vue";
import { store } from "../store";
import { monthLabel, ui } from "../ui";
import Icon from "./Icon.vue";

defineProps<{ onDark?: boolean }>();
// months viene ordenado del más reciente al más antiguo
const months = store.months;
const idx = computed(() => months.value.indexOf(ui.month));
const go = (delta: number) => {
  const next = months.value[idx.value + delta];
  if (next) ui.month = next;
};
</script>

<template>
  <div class="switcher" :class="{ dark: onDark }" role="group" aria-label="Mes">
    <button class="icon-btn" type="button" :disabled="idx >= months.length - 1" aria-label="Mes anterior" @click="go(1)">
      <Icon name="chevron-left" />
    </button>
    <label class="pick">
      <span class="sr-only">Elegir mes</span>
      <select v-model="ui.month" class="native" data-testid="month-select">
        <option v-for="m in months" :key="m" :value="m">{{ monthLabel(m) }}</option>
      </select>
      <span class="shown" aria-hidden="true">{{ monthLabel(ui.month) }}<Icon name="chevron-down" :size="18" /></span>
    </label>
    <button class="icon-btn" type="button" :disabled="idx <= 0" aria-label="Mes siguiente" @click="go(-1)">
      <Icon name="chevron-right" />
    </button>
  </div>
</template>

<style scoped>
.switcher {
  display: flex;
  align-items: center;
  gap: 2px;
}
.switcher.dark {
  color: var(--hero-text);
}
.switcher.dark .icon-btn:active:not(:disabled) {
  background: var(--hero-track);
}
.pick {
  position: relative;
  flex: 1;
  min-width: 0;
  display: flex;
  justify-content: center;
}
.native {
  position: absolute;
  inset: 0;
  width: 100%;
  opacity: 0;
  cursor: pointer;
}
.shown {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-family: var(--font-display);
  font-weight: 700;
  font-size: var(--fs-lg);
  pointer-events: none;
}
.pick:focus-within .shown {
  outline: 3px solid var(--accent);
  outline-offset: 4px;
  border-radius: 6px;
}
</style>
