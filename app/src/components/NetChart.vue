<script setup lang="ts">
/**
 * Lo que sobró (arriba) o faltó (abajo) cada mes. Barras divergentes con el cero en gris; el mes
 * seleccionado lleva su cifra. Cada barra es un botón: tocarla cambia el mes del resumen.
 */
import { computed } from "vue";
import type { MonthPoint } from "../core/reports";
import { fmt, fmtSigned, monthLabel, monthShort } from "../ui";

const props = defineProps<{ points: MonthPoint[]; selected: string; available: string[]; current?: string }>();
const emit = defineEmits<{ select: [month: string] }>();

const H = 132; // alto del área de barras en px
const geo = computed(() => {
  const maxPos = Math.max(0, ...props.points.map((p) => p.net));
  const maxNeg = Math.max(0, ...props.points.map((p) => -p.net));
  const span = maxPos + maxNeg || 1;
  const zero = (maxPos / span) * H; // distancia desde arriba hasta el cero
  return { zero, scale: H / span };
});

const bars = computed(() =>
  props.points.map((p) => {
    const h = Math.max(Math.abs(p.net) * geo.value.scale, p.net === 0 ? 0 : 3);
    const up = p.net >= 0;
    return {
      ...p,
      top: up ? geo.value.zero - h : geo.value.zero,
      height: h,
      up,
      enabled: props.available.includes(p.month),
      partial: !!props.current && p.month >= props.current,
      label: `${monthLabel(p.month)}${props.current && p.month >= props.current ? " (en curso)" : ""}: ${p.net >= 0 ? "te sobraron" : "te faltaron"} ${fmt(Math.abs(p.net))}. Ingresos ${fmt(p.income)}, gastos ${fmt(p.spend)}.`,
    };
  }),
);

/** Etiqueta sobre la barra: exacta hasta 10.000 €, compacta por encima («+12,3 mil €», «+1,2 M €»). La cifra
 * exacta ya está en la cabecera y en el nombre accesible de cada barra; así la etiqueta nunca desborda. */
const compact = new Intl.NumberFormat("es-ES", {
  notation: "compact",
  compactDisplay: "short",
  minimumFractionDigits: 0,
  maximumFractionDigits: 1,
  style: "currency",
  currency: "EUR",
  signDisplay: "exceptZero",
});
const barValue = (n: number) => (Math.abs(n) < 10000 ? fmtSigned(Math.round(n)).replace(",00", "") : compact.format(n));
</script>

<template>
  <div class="chart" role="group" aria-label="Lo que te sobró o faltó cada mes">
    <p v-if="bars.some((b) => b.partial)" class="legend xsmall muted" aria-hidden="true">* Mes en curso</p>
    <div class="plot" :style="{ height: `${H}px` }">
      <span class="zero" :style="{ top: `${geo.zero}px` }" aria-hidden="true" />
      <button
        v-for="b in bars"
        :key="b.month"
        type="button"
        class="col"
        :class="{ sel: b.month === selected }"
        :disabled="!b.enabled"
        :aria-pressed="b.month === selected"
        :aria-label="b.label"
        @click="emit('select', b.month)"
      >
        <span
          class="bar"
          :class="[b.up ? 'up' : 'down', { partial: b.partial }]"
          :style="{ top: `${b.top}px`, height: `${b.height}px` }"
          aria-hidden="true"
        />
        <span
          v-if="b.month === selected && b.net !== 0"
          class="value num"
          :style="b.up ? { top: `${Math.max(b.top - 22, 0)}px` } : { top: `${Math.min(b.top + b.height + 4, H - 18)}px` }"
          aria-hidden="true"
        >{{ barValue(b.net) }}</span>
        <span class="tip" role="presentation" aria-hidden="true">
          <strong>{{ monthLabel(b.month) }}</strong>
          <span>Ingresos {{ fmt(b.income) }}</span>
          <span>Gastos {{ fmt(b.spend) }}</span>
        </span>
      </button>
    </div>
    <div class="labels" aria-hidden="true">
      <span v-for="b in bars" :key="b.month" :class="{ sel: b.month === selected }">{{ monthShort(b.month) }}{{ b.partial ? "*" : "" }}</span>
    </div>
  </div>
</template>

<style scoped>
.chart {
  display: grid;
  gap: 6px;
}
.plot {
  position: relative;
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  margin-top: 22px;
}
.zero {
  position: absolute;
  left: 0;
  right: 0;
  height: 0;
  border-top: 1.5px solid var(--chart-zero);
  pointer-events: none;
}
.col {
  position: relative;
  height: 100%;
  border: 0;
  padding: 0;
  background: transparent;
  cursor: pointer;
  border-radius: 6px;
}
.col:disabled {
  cursor: default;
}
.col:hover:not(:disabled),
.col:focus-visible {
  background: color-mix(in srgb, var(--surface-2) 70%, transparent);
}
.bar {
  position: absolute;
  left: 22%;
  right: 22%;
  transition: top var(--dur) var(--ease), height var(--dur) var(--ease), opacity var(--dur) var(--ease);
  opacity: 0.55;
}
.col.sel .bar {
  opacity: 1;
}
.bar.up {
  background: var(--chart-pos);
  border-radius: 4px 4px 0 0;
}
.bar.down {
  background: var(--chart-neg);
  border-radius: 0 0 4px 4px;
}
/* Mes en curso: textura rayada (no solo color) para indicar que aún no ha terminado */
.bar.partial {
  background-image: repeating-linear-gradient(135deg, rgb(255 255 255 / 0.55) 0 3px, transparent 3px 7px);
}
.value {
  position: absolute;
  left: -20%;
  right: -20%;
  text-align: center;
  font-size: var(--fs-xs);
  font-weight: 700;
  color: var(--text);
  pointer-events: none;
}
/* En los extremos la etiqueta se ancla al borde de su columna para no salirse del gráfico */
.col:first-child .value {
  right: auto;
  left: 0;
  text-align: left;
}
.col:last-child .value {
  left: auto;
  right: 0;
  text-align: right;
}
.tip {
  position: absolute;
  bottom: calc(100% + 26px);
  left: 50%;
  transform: translateX(-50%);
  display: none;
  flex-direction: column;
  gap: 2px;
  padding: 8px 10px;
  border-radius: var(--r-sm);
  background: var(--text);
  color: var(--bg);
  font-size: var(--fs-xs);
  white-space: nowrap;
  z-index: 2;
  text-align: left;
}
@media (hover: hover) {
  .col:hover:not(:disabled) .tip {
    display: flex;
  }
}
.col:first-child .tip {
  left: 0;
  transform: none;
}
.col:last-child .tip {
  left: auto;
  right: 0;
  transform: none;
}
.legend {
  justify-self: end;
  margin-bottom: -18px;
}
.labels {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  text-align: center;
  font-size: var(--fs-xs);
  color: var(--text-2);
}
.labels .sel {
  color: var(--text);
  font-weight: 700;
  text-decoration: underline;
  text-decoration-color: var(--accent);
  text-decoration-thickness: 3px;
  text-underline-offset: 5px;
}
</style>
