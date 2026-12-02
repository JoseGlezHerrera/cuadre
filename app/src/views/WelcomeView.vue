<script setup lang="ts">
import { ref } from "vue";
import Icon from "../components/Icon.vue";
import ImportButton from "../components/ImportButton.vue";
import { store } from "../store";
import { errorText, notify, ui } from "../ui";

const busy = ref(false);
async function demo() {
  busy.value = true;
  try {
    await store.loadDemo();
    // El mes actual acaba de empezar: se enseña el último mes completo
    ui.month = store.months.value[1] ?? store.months.value[0] ?? "";
    notify("Cargados seis meses de datos de ejemplo");
  } catch (e) {
    notify(errorText(e), { kind: "error" });
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section class="welcome">
    <div class="intro">
      <p class="lead figure">¿Te cuadran las cuentas?</p>
      <p class="muted">
        Importa el archivo de movimientos de Trade Republic y verás en qué se va tu dinero, cómo va tu cartera y
        cuánto te tocaría pagar en la Renta si vendes.
      </p>
    </div>

    <div class="actions">
      <ImportButton label="Importar mi CSV" block />
      <button class="btn tonal block" type="button" :disabled="busy" data-testid="load-demo" @click="demo">
        <Icon name="sparkle" :size="20" />
        Probar con datos de ejemplo
      </button>
    </div>

    <section class="steps panel" aria-labelledby="steps-title">
      <h2 id="steps-title">Cómo sacar el CSV de Trade Republic</h2>
      <ol>
        <li>Abre la app de Trade Republic y entra en tu perfil.</li>
        <li>Ve a Extractos y elige Exportar transacciones, mejor desde que abriste la cuenta.</li>
        <li>Guarda el archivo en el móvil y pulsa «Importar mi CSV».</li>
      </ol>
    </section>

    <p class="privacy muted small">
      <Icon name="lock" :size="18" />
      <span>Todo se procesa en este dispositivo: sin cuentas, sin servidores y sin analítica. App independiente, sin relación con Trade Republic.</span>
    </p>
  </section>
</template>

<style scoped>
.welcome {
  display: grid;
  gap: 24px;
  max-width: 560px;
  margin: 0 auto;
  padding-top: 8px;
}
.intro {
  display: grid;
  gap: 12px;
}
.lead {
  font-size: clamp(2rem, 9vw, 2.75rem);
  line-height: 1.05;
  color: var(--primary);
}
.actions {
  display: grid;
  gap: 10px;
}
.steps {
  display: grid;
  gap: 10px;
}
.steps ol {
  margin: 0;
  padding-left: 1.3em;
  display: grid;
  gap: 8px;
}
.privacy {
  display: flex;
  gap: 10px;
  align-items: flex-start;
}
.privacy svg {
  flex: none;
  margin-top: 2px;
}
</style>
