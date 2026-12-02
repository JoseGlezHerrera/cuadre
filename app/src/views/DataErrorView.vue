<script setup lang="ts">
import { ref } from "vue";
import EmptyState from "../components/EmptyState.vue";
import { readFileText, store } from "../store";
import { confirmDialog, errorText, notify } from "../ui";

const busy = ref(false);

async function restore(ev: Event) {
  const el = ev.target as HTMLInputElement;
  const file = el.files?.[0];
  el.value = "";
  if (!file) return;
  busy.value = true;
  try {
    const next = store.parseBackup(await readFileText(file));
    await store.restore(next);
    notify(`Copia restaurada: ${next.transactions.length} movimientos`);
  } catch (e) {
    notify(errorText(e), { kind: "error" });
  } finally {
    busy.value = false;
  }
}

async function startOver() {
  const ok = await confirmDialog({
    title: "Empezar de cero",
    body: "Se borrará lo que hay guardado en este dispositivo y la app quedará vacía.",
    confirm: "Borrar y empezar",
    danger: true,
  });
  if (!ok) return;
  await store.wipe();
  notify("Datos borrados");
}
</script>

<template>
  <EmptyState icon="alert" title="No se pueden leer tus datos guardados">
    El archivo interno de la app está dañado. No se ha borrado nada: restaura una copia de seguridad o empieza de cero.
    <template #actions>
      <label class="btn primary" :aria-busy="busy">
        <input type="file" class="file" :disabled="busy" data-testid="restore-input-error" @change="restore" />
        Restaurar una copia
      </label>
      <button class="btn danger" type="button" :disabled="busy" @click="startOver">Empezar de cero</button>
    </template>
  </EmptyState>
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
  cursor: pointer;
}
</style>
