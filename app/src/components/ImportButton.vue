<script setup lang="ts">
import { Capacitor } from "@capacitor/core";
import { importBusy as busy, importFrom } from "../importFlow";
import { readFileBytes } from "../store";
import Icon from "./Icon.vue";

const props = defineProps<{ label?: string; variant?: "primary" | "tonal" | "ghost"; block?: boolean }>();
// En Android algunos gestores de archivos marcan los CSV y Excel con tipos MIME raros: allí no se filtra
// (se valida el contenido). En la web se sugieren los formatos que la app sabe leer.
const accept = Capacitor.isNativePlatform()
  ? undefined
  : ".csv,.tsv,.txt,.xls,.xlsx,.n43,.q43,.aeb,.aeb43,.csb43,text/csv,text/plain,text/tab-separated-values,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

function onFile(ev: Event) {
  const el = ev.target as HTMLInputElement;
  const file = el.files?.[0];
  el.value = "";
  if (!file) return;
  void importFrom(() => readFileBytes(file));
}
</script>

<template>
  <label class="btn" :class="[props.variant ?? 'primary', { block: props.block }]" :aria-busy="busy">
    <input
      type="file"
      class="file"
      :accept="accept"
      :disabled="busy"
      data-testid="csv-input"
      @change="onFile"
    />
    <Icon v-if="!busy" name="upload" :size="20" />
    <span v-else class="spinner" aria-hidden="true" />
    <span class="btn-label">{{ busy ? "Importando…" : (props.label ?? "Importar movimientos") }}</span>
  </label>
</template>

<style scoped>
label {
  position: relative;
  overflow: hidden;
}
.file {
  position: absolute;
  inset: 0;
  opacity: 0;
  width: 100%;
  cursor: pointer;
}
label:focus-within {
  outline: 3px solid var(--accent);
  outline-offset: 2px;
}
.spinner {
  width: 18px;
  height: 18px;
  border-radius: 50%;
  border: 2px solid currentColor;
  border-right-color: transparent;
  animation: spin 0.8s linear infinite;
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
