<script setup lang="ts">
/** Gasto por categoría: una sola tinta (magnitud), cifra al final de cada fila. Tocar abre sus movimientos. */
import { computed } from "vue";
import { categoryIcon, fmt } from "../ui";
import Icon from "./Icon.vue";

const props = defineProps<{ items: { category: string; amount: number }[]; total: number }>();
const emit = defineEmits<{ open: [category: string] }>();

const positive = computed(() => props.items.filter((i) => i.amount > 0));
const refunds = computed(() => props.items.filter((i) => i.amount < 0));
const max = computed(() => Math.max(1, ...positive.value.map((i) => i.amount)));
const share = (v: number) => (props.total > 0 ? Math.round((v / props.total) * 100) : 0);
</script>

<template>
  <ul class="group">
    <li v-for="i in positive" :key="i.category">
      <button type="button" class="row cat" @click="emit('open', i.category)">
        <span class="avatar" aria-hidden="true"><Icon :name="categoryIcon(i.category)" :size="20" /></span>
        <span class="row-main">
          <span class="line">
            <span class="name">{{ i.category }}</span>
            <span class="num amount">{{ fmt(i.amount) }}</span>
          </span>
          <span class="track" aria-hidden="true">
            <span class="fill" :style="{ width: `${(i.amount / max) * 100}%` }" />
          </span>
        </span>
        <span class="share num muted">{{ share(i.amount) }} %<span class="sr-only"> del gasto. Ver sus movimientos</span></span>
      </button>
    </li>
    <li v-for="i in refunds" :key="i.category" class="row">
      <span class="avatar" aria-hidden="true"><Icon :name="categoryIcon(i.category)" :size="20" /></span>
      <span class="row-main">
        <span class="line">
          <span class="ellipsis">{{ i.category }}</span>
          <span class="num pos amount">+{{ fmt(-i.amount) }}</span>
        </span>
        <span class="muted xsmall">Devoluciones mayores que el gasto</span>
      </span>
    </li>
  </ul>
</template>

<style scoped>
.cat {
  align-items: center;
}
.avatar {
  display: grid;
  place-items: center;
  flex: none;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  background: var(--primary-soft);
  color: var(--primary);
}
.line {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 12px;
}
.name {
  min-width: 0;
  overflow-wrap: anywhere;
}
.amount {
  font-weight: 600;
}
.track {
  display: block;
  height: 6px;
  margin-top: 8px;
  border-radius: 3px;
  background: var(--surface-2);
  overflow: hidden;
}
.fill {
  display: block;
  height: 100%;
  min-width: 4px;
  border-radius: 0 3px 3px 0;
  background: var(--primary);
  transition: width var(--dur) var(--ease);
}
.share {
  width: 3.2em;
  text-align: right;
  font-size: var(--fs-sm);
}
</style>
