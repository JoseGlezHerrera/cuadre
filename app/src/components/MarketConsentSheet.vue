<script setup lang="ts">
/**
 * Qué se envía y a quién, antes de encender las cotizaciones en línea (y después, para consultarlo).
 * Encender sin haber pasado por aquí no es posible: el ajuste guarda cuándo se aceptó.
 */
import { computed, ref } from "vue";
import { consentSheet, turnOn } from "../marketUi";
import Icon from "./Icon.vue";
import Sheet from "./Sheet.vue";

const open = computed(() => consentSheet.value !== null);
const enabling = computed(() => consentSheet.value === "enable");
const busy = ref(false);

async function accept() {
  if (busy.value) return;
  busy.value = true;
  consentSheet.value = null;
  try {
    await turnOn();
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <Sheet :open="open" title="Cotizaciones en línea" @close="consentSheet = null">
    <p>
      Cuadre pide los precios de tus acciones, ETF y fondos para valorar la cartera sola, y te deja buscar otros
      valores y seguirlos. Es lo único para lo que se conecta a internet, y solo si lo activas.
    </p>

    <div class="block" data-testid="market-sent">
      <h3><Icon name="upload" :size="20" /> Lo que sale del móvil</h3>
      <ul>
        <li>El <strong>ISIN</strong> de cada valor que tienes o de tus planes (por ejemplo, US67066G1040), para encontrar dónde cotiza.</li>
        <li>Los <strong>símbolos</strong> (por ejemplo, NVD.F) y las <strong>monedas</strong> (USD), para pedir precios, gráficas y el cambio.</li>
        <li>Lo que escribes en el <strong>buscador</strong>, solo con letras, números y espacios, cuando paras de escribir.</li>
        <li>Para las compras de tus planes, los cierres de las últimas semanas o del último año: nunca las fechas de tus compras.</li>
        <li>Tu <strong>clave de EODHD</strong>, solo a EODHD.</li>
      </ul>
    </div>

    <div class="block">
      <h3><Icon name="lock" :size="20" /> Lo que no sale nunca</h3>
      <p>
        Importes, número de acciones, saldos, movimientos, IBAN ni nada de tus cuentas, tampoco de las compras que
        apuntas a mano. EODHD ve qué valores consultas y qué buscas (y por tanto puede deducir cuáles tienes o te
        interesan), pero no cuántos ni por cuánto.
      </p>
    </div>

    <div class="block">
      <h3><Icon name="globe" :size="20" /> A quién</h3>
      <ul>
        <li>
          <strong>EODHD</strong> (eodhd.com), con tu propia clave: precios con 15–20 minutos de retraso. La clave gratuita
          da 20 peticiones al día; con ella, los precios se actualizan al abrir la app, como mucho una vez por hora.
        </li>
        <li>
          <strong>El Banco Central Europeo</strong> (data-api.ecb.europa.eu), sin clave: el cambio oficial del día para lo
          que no cotiza en euros.
        </li>
      </ul>
      <p class="muted small">Como en cualquier conexión, los dos ven la dirección IP de tu red.</p>
    </div>

    <div class="block">
      <h3><Icon name="refresh" :size="20" /> Cuándo</h3>
      <p>
        Al abrir la app, al volver a ella y, con un plan de pago, cada 15 minutos mientras la tienes delante. Nunca en
        segundo plano.
      </p>
    </div>

    <div class="block">
      <h3><Icon name="key" :size="20" /> Tu clave</h3>
      <p>
        La escribes en un cuadro del propio Android: se guarda cifrada con el almacén de claves del móvil, no pasa por la
        parte web de la app y no va en las copias de seguridad.
      </p>
    </div>

    <p class="muted small">
      Lo apagas cuando quieras en Ajustes, y apagado Cuadre no se conecta a nada. Los precios descargados y la clave se
      borran con «Borrar todos los datos».
    </p>

    <div v-if="enabling" class="actions">
      <button class="btn" type="button" @click="consentSheet = null">Ahora no</button>
      <button class="btn primary" type="button" data-testid="market-accept" :disabled="busy" @click="accept">Activar</button>
    </div>
  </Sheet>
</template>

<style scoped>
.block {
  display: grid;
  gap: 6px;
}
.block h3 {
  display: flex;
  align-items: center;
  gap: 8px;
}
.block h3 svg {
  flex: none;
  color: var(--primary);
}
.block ul {
  margin: 0;
  padding-left: 1.2em;
  display: grid;
  gap: 6px;
}
.block p {
  margin: 0;
}
.actions {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 10px;
}
</style>
