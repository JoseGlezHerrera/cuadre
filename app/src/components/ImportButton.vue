<script setup lang="ts">
import { Capacitor } from "@capacitor/core";
import { ref } from "vue";
import { readFileText, store } from "../store";
import { errorText, importReport, notify, ui } from "../ui";
import Icon from "./Icon.vue";

const props = defineProps<{ label?: string; variant?: "primary" | "tonal" | "ghost"; block?: boolean }>();
const busy = ref(false);
// En Android algunos gestores de archivos marcan el CSV con un tipo MIME raro: allí no se filtra y se valida el contenido
const accept = Capacitor.isNativePlatform() ? undefined : ".csv,text/csv";

async function onFile(ev: Event) {
  const el = ev.target as HTMLInputElement;
  const file = el.files?.[0];
  el.value = "";
  if (!file || busy.value) return;
  busy.value = true;
  try {
    const report = await store.importCsvText(await readFileText(file), file.name);
    importReport.value = report;
    if (report.inserted && !store.months.value.includes(ui.month)) ui.month = store.months.value[0] ?? "";
  } catch (e) {
    notify(errorText(e), { kind: "error" });
  } finally {
    busy.value = false;
  }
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
    <span class="btn-label">{{ busy ? "Importando…" : (props.label ?? "Importar CSV") }}</span>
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
