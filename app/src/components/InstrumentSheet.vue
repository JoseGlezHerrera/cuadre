<script setup lang="ts">
/**
 * De dónde sale el precio de un valor: Cuadre busca dónde cotiza por el ISIN y elige un listado (en euros si
 * lo hay). Aquí se puede elegir otro, escribir el símbolo a mano o dejarlo sin precio automático.
 */
import { computed, ref, useId, watch } from "vue";
import { ECB_CURRENCIES } from "../core/market/ecb";
import { exchangeName, listingKind } from "../core/market/labels";
import { CODE_RE, type Listing } from "../core/market/types";
import { market } from "../market";
import { store } from "../store";
import { errorText, notify } from "../ui";
import Sheet from "./Sheet.vue";

const props = defineProps<{ isin: string | null; name: string }>();
const emit = defineEmits<{ close: [] }>();

type Choice = "auto" | "none" | "custom" | `code:${string}`;
const choice = ref<Choice>("auto");
const customCode = ref("");
const customCurrency = ref("USD");
const error = ref<string | null>(null);
const busy = ref(false);
const uid = useId();

const CURRENCIES = ["EUR", "USD", "GBP", "GBX", ...ECB_CURRENCIES.filter((c) => c !== "USD" && c !== "GBP")];
const override = computed(() => store.data.value.settings.market.overrides.find((o) => o.isin === props.isin) ?? null);
const candidates = computed<Listing[]>(() => (props.isin ? market.candidates(props.isin) : []));
const resolved = computed(() => !!props.isin && market.cache.value.resolved.some((r) => r.isin === props.isin));
const auto = computed(() => candidates.value[0] ?? null);

watch(
  () => props.isin,
  (isin) => {
    if (!isin) return;
    const o = override.value;
    error.value = null;
    customCode.value = "";
    customCurrency.value = "USD";
    if (!o) choice.value = "auto";
    else if (o.code === null) choice.value = "none";
    else if (candidates.value.some((c) => c.code === o.code)) choice.value = `code:${o.code}`;
    else {
      choice.value = "custom";
      customCode.value = o.code;
      customCurrency.value = o.currency ?? "USD";
    }
  },
  { immediate: true },
);

async function save() {
  if (!props.isin || busy.value) return;
  error.value = null;
  let arg: Pick<Listing, "code" | "currency" | "name"> | null | "auto";
  if (choice.value === "auto") arg = "auto";
  else if (choice.value === "none") arg = null;
  else if (choice.value === "custom") {
    const code = customCode.value.trim().toUpperCase();
    if (!CODE_RE.test(code)) {
      error.value = "Escribe el símbolo con su bolsa detrás de un punto, como NVDA.US o VUSA.AS.";
      return;
    }
    arg = { code, currency: customCurrency.value, name: props.name };
  } else {
    const l = candidates.value.find((c) => `code:${c.code}` === choice.value);
    if (!l) return;
    arg = { code: l.code, currency: l.currency, name: l.name };
  }
  busy.value = true;
  try {
    await store.setInstrument(props.isin, arg);
    notify(arg === null ? "Sin precio automático para este valor" : "Cotización guardada");
    emit("close");
    void market.wake();
  } catch (e) {
    error.value = errorText(e);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <Sheet :open="!!isin" :title="`Cotización de ${name}`" @close="emit('close')">
    <p class="muted small">
      Cuadre busca dónde cotiza por el ISIN ({{ isin }}) y usa, si existe, un mercado en euros. Si prefieres otro, elígelo
      aquí.
    </p>
    <p v-if="resolved && !candidates.length" class="notice" data-testid="instrument-none-found">
      <span>
        EODHD no tiene este ISIN. Puede que no cotice en bolsa (por ejemplo, un producto de mercado privado). Si conoces su
        símbolo, escríbelo; si no, se usa el precio que pongas a mano o el de tu última operación.
      </span>
    </p>
    <p v-else-if="!resolved" class="muted small">Aún no se ha buscado este valor: se hará en la próxima actualización.</p>

    <form class="form" @submit.prevent="save">
      <fieldset class="choices">
        <legend class="sr-only">De dónde sale el precio</legend>
        <label class="choice">
          <input v-model="choice" type="radio" :name="uid" value="auto" />
          <span class="row-main">
            <span>Automático</span>
            <span class="muted xsmall">
              {{ auto ? `Ahora: ${auto.code}, ${exchangeName(auto.code)}, en ${auto.currency}` : "El primero que se encuentre" }}
            </span>
          </span>
        </label>
        <label v-for="l in candidates" :key="l.code" class="choice" data-testid="instrument-option">
          <input v-model="choice" type="radio" :name="uid" :value="`code:${l.code}`" />
          <span class="row-main">
            <span class="wrap">{{ l.code }}, {{ exchangeName(l.code) }}</span>
            <span class="muted xsmall wrap">{{ l.name }} ({{ listingKind(l.type).toLowerCase() }} en {{ l.currency }})</span>
          </span>
        </label>
        <label class="choice">
          <input v-model="choice" type="radio" :name="uid" value="custom" />
          <span class="row-main">
            <span>Otro símbolo</span>
            <span class="muted xsmall">El que use EODHD, con su bolsa: NVDA.US, VUSA.AS…</span>
          </span>
        </label>
        <div v-if="choice === 'custom'" class="custom">
          <label class="field">
            <span>Símbolo</span>
            <input
              v-model="customCode"
              class="input"
              autocomplete="off"
              autocapitalize="characters"
              spellcheck="false"
              maxlength="26"
              data-testid="instrument-code"
              :aria-invalid="error ? 'true' : undefined"
            />
          </label>
          <label class="field">
            <span>Moneda</span>
            <select v-model="customCurrency" class="select" data-testid="instrument-currency">
              <option v-for="c in CURRENCIES" :key="c" :value="c">{{ c === "GBX" ? "GBX (peniques)" : c }}</option>
            </select>
          </label>
        </div>
        <label class="choice">
          <input v-model="choice" type="radio" :name="uid" value="none" data-testid="instrument-off" />
          <span class="row-main">
            <span>Sin precio automático</span>
            <span class="muted xsmall">No se pide nada de este valor: se usa el precio que pongas a mano.</span>
          </span>
        </label>
      </fieldset>
      <p v-if="error" class="notice error" role="alert"><span>{{ error }}</span></p>
      <button class="btn primary block" type="submit" :disabled="busy" data-testid="instrument-save">Guardar</button>
    </form>
  </Sheet>
</template>

<style scoped>
.form {
  display: grid;
  gap: 14px;
}
.choices {
  margin: 0;
  padding: 0;
  border: 1px solid var(--line);
  border-radius: var(--r-md);
  overflow: hidden;
}
.choice {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 56px;
  padding: 10px 16px;
  cursor: pointer;
}
.choices > * + * {
  border-top: 1px solid var(--line);
}
.choice input {
  flex: none;
  width: 22px;
  height: 22px;
  margin: 0;
  accent-color: var(--primary);
}
.choice:focus-within {
  outline: 3px solid var(--accent);
  outline-offset: -3px;
}
.custom {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 9em);
  gap: 10px;
  padding: 10px 16px 14px 50px;
}
@media (max-width: 380px) {
  .custom {
    grid-template-columns: minmax(0, 1fr);
    padding-left: 16px;
  }
}
</style>
