<script setup lang="ts">
/**
 * Gráfica de precio de un valor: una sola línea (2 px), rejilla discreta y, al tocar o con las flechas del
 * teclado, una línea vertical que se engancha al punto más cercano con su precio y su fecha. Debajo, los datos
 * principales en una tabla. Todo se pinta como texto: nada de lo que llega del proveedor va a innerHTML.
 */
import { computed, ref, useId, watch } from "vue";

export interface ChartPoint {
  /** Etiqueta del eje: fecha («4 dic 2026») u hora («15:35»). */
  label: string;
  value: number;
}

const props = defineProps<{ points: ChartPoint[]; format: (v: number) => string; title: string }>();

const W = 640;
const H = 240;
// Arriba queda sitio para la etiqueta del punto activo: nunca tapa la línea ni lo que hay encima
const PAD = { top: 52, right: 12, bottom: 28, left: 12 };
const uid = useId();
const active = ref<number | null>(null);

const range = computed(() => {
  const vals = props.points.map((p) => p.value);
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const pad = (hi - lo || Math.abs(hi) || 1) * 0.08;
  return { lo: lo - pad, hi: hi + pad, min: lo, max: hi };
});
const x = (i: number) => PAD.left + (props.points.length <= 1 ? 0 : (i / (props.points.length - 1)) * (W - PAD.left - PAD.right));
const y = (v: number) => PAD.top + (1 - (v - range.value.lo) / (range.value.hi - range.value.lo || 1)) * (H - PAD.top - PAD.bottom);
const path = computed(() => props.points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(""));
const grid = computed(() => {
  const { min, max } = range.value;
  // La línea del medio no es un precio real: redondeada (137,035 → 137,04), como los demás
  const mid = Number(((min + max) / 2).toPrecision(5));
  return [max, mid, min].map((v) => ({ v, y: y(v) }));
});

const first = computed(() => props.points[0]);
const last = computed(() => props.points[props.points.length - 1]);
const extremes = computed(() => {
  let lo = 0;
  let hi = 0;
  props.points.forEach((p, i) => {
    if (p.value < props.points[lo].value) lo = i;
    if (p.value > props.points[hi].value) hi = i;
  });
  return { lo: props.points[lo], hi: props.points[hi] };
});
const change = computed(() => (first.value && last.value && first.value.value ? last.value.value / first.value.value - 1 : null));
const pctText = (v: number) => `${v > 0 ? "+" : ""}${(v * 100).toLocaleString("es-ES", { maximumFractionDigits: 1, minimumFractionDigits: 1 })} %`;
const summary = computed(() => {
  if (!first.value || !last.value) return "";
  const parts = [`${props.title}: de ${props.format(first.value.value)} (${first.value.label}) a ${props.format(last.value.value)} (${last.value.label})`];
  if (change.value !== null) parts.push(pctText(change.value));
  parts.push(`mínimo ${props.format(extremes.value.lo.value)}, máximo ${props.format(extremes.value.hi.value)}`);
  return parts.join("; ") + ".";
});

watch(
  () => props.points,
  () => (active.value = null),
);

const svg = ref<SVGSVGElement | null>(null);
function nearest(clientX: number) {
  const el = svg.value;
  if (!el || !props.points.length) return;
  const r = el.getBoundingClientRect();
  const px = ((clientX - r.left) / r.width) * W;
  const t = (px - PAD.left) / (W - PAD.left - PAD.right);
  active.value = Math.max(0, Math.min(props.points.length - 1, Math.round(t * (props.points.length - 1))));
}
function onKey(e: KeyboardEvent) {
  const n = props.points.length;
  if (!n) return;
  const step = e.shiftKey ? Math.max(1, Math.round(n / 10)) : 1;
  const cur = active.value ?? n - 1;
  const next = e.key === "ArrowLeft" ? cur - step : e.key === "ArrowRight" ? cur + step : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : null;
  if (next === null) return;
  e.preventDefault();
  active.value = Math.max(0, Math.min(n - 1, next));
}
const tip = computed(() => {
  if (active.value === null) return null;
  const p = props.points[active.value];
  if (!p) return null;
  const left = (x(active.value) / W) * 100;
  return { p, cx: x(active.value), cy: y(p.value), left: Math.min(78, Math.max(22, left)) };
});
</script>

<template>
  <figure class="chart">
    <div
      class="plot"
      tabindex="0"
      role="group"
      :aria-label="`${summary} Usa las flechas para recorrer los precios.`"
      :aria-describedby="`${uid}-live`"
      data-testid="price-chart"
      @keydown="onKey"
      @blur="active = null"
    >
      <svg
        ref="svg"
        :viewBox="`0 0 ${W} ${H}`"
        preserveAspectRatio="none"
        aria-hidden="true"
        @pointermove="nearest($event.clientX)"
        @pointerdown="nearest($event.clientX)"
        @pointerleave="active = null"
      >
        <line v-for="g in grid" :key="g.y" class="grid" :x1="PAD.left" :x2="W - PAD.right" :y1="g.y" :y2="g.y" vector-effect="non-scaling-stroke" />
        <path class="line" :d="path" vector-effect="non-scaling-stroke" />
        <template v-if="tip">
          <line class="cross" :x1="tip.cx" :x2="tip.cx" :y1="PAD.top - 6" :y2="H - PAD.bottom" vector-effect="non-scaling-stroke" />
        </template>
      </svg>
      <!-- Mientras recorres la gráfica manda la etiqueta del punto: las del eje se apartan para no quedar debajo -->
      <template v-if="!tip">
        <span v-for="g in grid" :key="`l${g.y}`" class="ylabel xsmall muted" :style="{ top: `${(g.y / H) * 100}%` }">{{ format(g.v) }}</span>
      </template>
      <!-- El punto, en HTML: con la gráfica estirada a lo ancho, un círculo SVG saldría ovalado -->
      <span v-if="tip" class="dot" :style="{ left: `${(tip.cx / W) * 100}%`, top: `${(tip.cy / H) * 100}%` }" />
      <div v-if="tip" class="tip" :style="{ left: `${tip.left}%` }">
        <strong class="num">{{ format(tip.p.value) }}</strong>
        <span class="muted xsmall">{{ tip.p.label }}</span>
      </div>
      <div class="xaxis xsmall muted">
        <span>{{ first?.label }}</span>
        <span>{{ last?.label }}</span>
      </div>
    </div>
    <p :id="`${uid}-live`" class="sr-only" aria-live="polite">{{ tip ? `${tip.p.label}: ${format(tip.p.value)}` : "" }}</p>
    <details class="data">
      <summary class="small">Ver los datos</summary>
      <table class="small">
        <caption class="sr-only">{{ title }}</caption>
        <tbody>
          <tr><th scope="row">Inicio</th><td>{{ first?.label }}</td><td class="num">{{ first ? format(first.value) : "" }}</td></tr>
          <tr><th scope="row">Último</th><td>{{ last?.label }}</td><td class="num">{{ last ? format(last.value) : "" }}</td></tr>
          <tr><th scope="row">Mínimo</th><td>{{ extremes.lo?.label }}</td><td class="num">{{ extremes.lo ? format(extremes.lo.value) : "" }}</td></tr>
          <tr><th scope="row">Máximo</th><td>{{ extremes.hi?.label }}</td><td class="num">{{ extremes.hi ? format(extremes.hi.value) : "" }}</td></tr>
          <tr v-if="change !== null"><th scope="row">Variación</th><td></td><td class="num">{{ pctText(change) }}</td></tr>
        </tbody>
      </table>
    </details>
  </figure>
</template>

<style scoped>
.chart {
  margin: 0;
  display: grid;
  gap: 8px;
}
.plot {
  position: relative;
  border-radius: var(--r-sm);
  touch-action: pan-y;
}
.plot:focus-visible {
  outline: 3px solid var(--accent);
  outline-offset: 2px;
}
svg {
  display: block;
  width: 100%;
  height: 240px;
  overflow: visible;
}
.grid {
  stroke: var(--line);
  stroke-width: 1;
}
.line {
  fill: none;
  stroke: var(--primary);
  stroke-width: 2;
  stroke-linejoin: round;
  stroke-linecap: round;
}
.cross {
  stroke: var(--text-2);
  stroke-width: 1;
}
.dot {
  position: absolute;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: var(--primary);
  border: 2px solid var(--surface);
  transform: translate(-50%, -50%);
  pointer-events: none;
}
.ylabel {
  position: absolute;
  right: 4px;
  transform: translateY(-120%);
  pointer-events: none;
  background: color-mix(in srgb, var(--surface) 90%, transparent);
  padding: 0 4px;
  border-radius: 4px;
}
.tip {
  position: absolute;
  top: 0;
  transform: translateX(-50%);
  display: grid;
  justify-items: center;
  gap: 0;
  padding: 6px 10px;
  border-radius: var(--r-sm);
  background: var(--surface);
  border: 1px solid var(--line);
  box-shadow: var(--shadow-1, 0 2px 8px rgb(0 0 0 / 0.12));
  pointer-events: none;
  white-space: nowrap;
}
.xaxis {
  display: flex;
  justify-content: space-between;
  margin-top: -22px;
  padding: 0 4px;
  pointer-events: none;
}
.data summary {
  cursor: pointer;
  color: var(--primary);
  font-weight: 600;
  min-height: 44px;
  display: flex;
  align-items: center;
}
.data table {
  width: 100%;
  border-collapse: collapse;
}
.data th,
.data td {
  text-align: left;
  padding: 6px 4px;
  border-top: 1px solid var(--line);
  font-weight: 400;
}
.data td.num {
  text-align: right;
}
</style>
