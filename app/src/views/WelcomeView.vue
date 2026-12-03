<script setup lang="ts">
import { Capacitor } from "@capacitor/core";
import { ref } from "vue";
import Icon from "../components/Icon.vue";
import ImportButton from "../components/ImportButton.vue";
import { store } from "../store";
import { errorText, notify, ui } from "../ui";

const busy = ref(false);
// «Compartir → Cuadre» solo existe en la app de Android
const native = Capacitor.isNativePlatform();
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
        Importa los movimientos de tu banco o de Trade Republic y verás en qué se va tu dinero, cómo va tu cartera
        y cuánto te tocaría pagar en la Renta si vendes.
      </p>
    </div>

    <div class="actions">
      <ImportButton label="Importar mis movimientos" block />
      <button class="btn tonal block" type="button" :disabled="busy" data-testid="load-demo" @click="demo">
        <Icon name="sparkle" :size="20" />
        Probar con datos de ejemplo
      </button>
    </div>

    <section class="steps panel" aria-labelledby="steps-title">
      <h2 id="steps-title">De dónde sacar tus movimientos</h2>
      <ul>
        <li>
          <strong>Trade Republic:</strong> en tu perfil, Extractos, Exportar transacciones (mejor desde que abriste la
          cuenta).
        </li>
        <li><strong>CaixaBank o imagin:</strong> descarga los movimientos de la cuenta en Excel desde la banca online.</li>
        <li><strong>Revolut y N26:</strong> el CSV de movimientos de su web o su app se importa solo.</li>
        <li>
          <strong>Cualquier banco español:</strong> el fichero «Norma 43» (o «cuaderno 43») de la banca online se
          importa solo.
        </li>
        <li>
          <strong>Otro banco:</strong> su CSV o Excel de movimientos. La primera vez te preguntaré qué es cada columna y
          lo recordaré.
        </li>
      </ul>
      <p v-if="native" class="muted small">
        Atajo: en la app del banco, pulsa «Compartir» sobre el archivo exportado y elige Cuadre.
      </p>
    </section>

    <p class="privacy muted small">
      <Icon name="lock" :size="18" />
      <span>Todo se procesa en este dispositivo: sin cuentas, sin servidores y sin analítica. App independiente, sin relación con ningún banco.</span>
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
.steps ul {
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
