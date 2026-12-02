<script setup lang="ts">
/**
 * Reparto de la cartera: barra apilada con la paleta categórica validada (orden fijo, sin ciclar),
 * 2 px de separación entre tramos y leyenda con nombre, porcentaje e importe (la identidad nunca
 * depende solo del color). Más de 7 posiciones se agrupan en «Otras».
 */
import { computed } from "vue";
import { fmt, pct } from "../ui";

const props = defineProps<{ items: { key: string; name: string; value: number }[] }>();

const SLOTS = 8;
const segments = computed(() => {
  const sorted = [...props.items].filter((i) => i.value > 0).sort((a, b) => b.value - a.value);
  const head = sorted.length > SLOTS ? sorted.slice(0, SLOTS - 1) : sorted;
  const rest = sorted.length > SLOTS ? sorted.slice(SLOTS - 1) : [];
  const list = rest.length
    ? [...head, { key: "__otras", name: `Otras (${rest.length})`, value: rest.reduce((a, r) => a + r.value, 0) }]
    : head;
  const total = list.reduce((a, s) => a + s.value, 0) || 1;
  return list.map((s, i) => ({ ...s, share: s.value / total, slot: i + 1 }));
});
</script>

<template>
  <div class="alloc">
    <div class="bar" role="img" :aria-label="`Reparto: ${segments.map((s) => `${s.name} ${pct(s.share, 0)}`).join(', ')}`">
      <span
        v-for="s in segments"
        :key="s.key"
        class="seg"
        :class="`c${s.slot}`"
        :style="{ flexGrow: s.share }"
      />
    </div>
    <ul class="legend">
      <li v-for="s in segments" :key="s.key">
        <span class="dot" :class="`c${s.slot}`" aria-hidden="true" />
        <span class="ellipsis name">{{ s.name }}</span>
        <span class="num muted">{{ pct(s.share, 0) }}</span>
        <span class="num value">{{ fmt(s.value) }}</span>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.alloc {
  display: grid;
  gap: 12px;
}
.bar {
  display: flex;
  gap: 2px;
  height: 14px;
  border-radius: 7px;
  overflow: hidden;
}
.seg {
  flex-basis: 0;
  min-width: 4px;
}
.legend {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 8px;
}
.legend li {
  display: grid;
  grid-template-columns: 12px minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 10px;
  font-size: var(--fs-sm);
}
.dot {
  width: 12px;
  height: 12px;
  border-radius: 3px;
}
.value {
  min-width: 6.5em;
  text-align: right;
}
/* Paleta categórica validada (dataviz): claro / oscuro */
.c1 { background: #257de0; }
.c2 { background: #f47230; }
.c3 { background: #00b894; }
.c4 { background: #f2a600; }
.c5 { background: #ee7fac; }
.c6 { background: #008a17; }
.c7 { background: #6a4ce2; }
.c8 { background: #ec4647; }
@media (prefers-color-scheme: dark) {
  .c1 { background: #338ced; }
  .c2 { background: #e76624; }
  .c3 { background: #00a888; }
  .c4 { background: #d28e05; }
  .c5 { background: #e24d8b; }
  .c6 { background: #0aac23; }
  .c7 { background: #9887ef; }
  .c8 { background: #eb6263; }
}
</style>
