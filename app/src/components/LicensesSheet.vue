<script setup lang="ts">
import { ref, watch } from "vue";
import Sheet from "./Sheet.vue";

interface License {
  name: string;
  version: string;
  license: string;
  text: string;
}
const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: [] }>();
const list = ref<License[] | null>(null);
const failed = ref(false);

// licenses.json lo genera el build (plugin en vite.config.ts) con los paquetes que de verdad van en la app
watch(
  () => props.open,
  async (open) => {
    if (!open || list.value) return;
    try {
      const r = await fetch("./licenses.json");
      if (!r.ok) throw new Error(String(r.status));
      const data: unknown = await r.json();
      list.value = Array.isArray(data) ? (data as License[]) : [];
    } catch {
      failed.value = true;
    }
  },
);
</script>

<template>
  <Sheet :open="open" title="Licencias de código abierto" @close="emit('close')">
    <p class="muted small">
      Cuadre usa estos componentes de código abierto. La versión Android incluye además Capacitor para Android y
      bibliotecas AndroidX (Apache 2.0).
    </p>
    <p v-if="failed" class="muted">La lista de licencias solo está disponible en la versión compilada.</p>
    <p v-else-if="!list" class="muted">Cargando…</p>
    <ul v-else class="lic">
      <li v-for="l in list" :key="l.name">
        <details>
          <summary>
            <span class="wrap">{{ l.name }} {{ l.version }}</span>
            <span class="muted small">{{ l.license }}</span>
          </summary>
          <pre>{{ l.text || "Texto de la licencia no incluido por el paquete." }}</pre>
        </details>
      </li>
    </ul>
  </Sheet>
</template>

<style scoped>
.lic {
  list-style: none;
  margin: 0;
  padding: 0;
}
.lic li {
  border-top: 1px solid var(--line);
}
summary {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  align-items: center;
  min-height: 48px;
  cursor: pointer;
}
pre {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font-size: var(--fs-xs);
  background: var(--surface-2);
  padding: 12px;
  border-radius: var(--r-sm);
  max-height: 240px;
  overflow: auto;
}
</style>
