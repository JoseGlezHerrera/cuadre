<script setup lang="ts">
import { computed, ref } from "vue";
import { transferCounterparties, type Counterparty } from "../core/data";
import { store } from "../store";
import { errorText, maskIban, notify } from "../ui";

const props = defineProps<{ inBanner?: boolean }>();
const list = computed(() => transferCounterparties(store.data.value));
const busy = ref(false);

async function toggle(cp: Counterparty) {
  busy.value = true;
  try {
    await store.setOwnAccount(cp, !cp.own, !props.inBanner);
  } catch (e) {
    notify(errorText(e), { kind: "error" });
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <p v-if="!list.length" class="muted small">Aún no hay transferencias.</p>
  <ul v-else class="group">
    <li v-for="cp in list" :key="cp.iban || cp.name">
      <label class="row toggle">
        <span class="row-main">
          <span class="wrap">{{ cp.name || "Sin nombre" }}</span>
          <span class="muted xsmall">{{ cp.iban ? maskIban(cp.iban) : "Sin IBAN" }}, {{ cp.count }} {{ cp.count === 1 ? "movimiento" : "movimientos" }}</span>
        </span>
        <input type="checkbox" role="switch" class="switch" :checked="cp.own" :disabled="busy" :aria-label="`${cp.name || 'Cuenta'} es mía`" @change="toggle(cp)" />
      </label>
    </li>
  </ul>
</template>

<style scoped>
.toggle {
  cursor: pointer;
}
</style>
