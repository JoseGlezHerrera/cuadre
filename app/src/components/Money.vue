<script setup lang="ts">
/**
 * Cifra en euros. `tone` colorea solo resultados (ganancia/pérdida, sobra/falta), no cualquier importe.
 * `big` separa la parte decimal para el tratamiento tipográfico de las cifras protagonistas.
 */
import { computed } from "vue";
import { fmt, fmtSigned, splitEur } from "../ui";

const props = defineProps<{ value: number | null | undefined; signed?: boolean; tone?: boolean; big?: boolean }>();
const parts = computed(() => (props.value == null ? null : splitEur(props.value)));
const toneClass = computed(() => {
  if (!props.tone || props.value == null) return "";
  return props.value > 0.004 ? "pos" : props.value < -0.004 ? "neg" : "";
});
const label = computed(() => (props.signed ? fmtSigned(props.value) : fmt(props.value)));

/**
 * Ancho de la cifra grande en em, con los avances medidos de Bricolage Grotesque Bold (tracking incluido)
 * y un 4 % de margen. Con él la cifra se encoge para caber en su contenedor en vez de desbordarlo
 * (importes extremos, pantallas de 320 px o texto ampliado).
 */
const fitWidth = computed(() => {
  const p = parts.value;
  if (!p) return "1";
  const digits = p.int.replace(/\D/g, "").length;
  const seps = p.int.length - digits;
  const sign = props.signed && p.sign ? 0.53 : 0;
  const decimals = 0.7; // ",00" a media altura
  const currency = 0.51; // " €" a media altura
  return ((sign + digits * 0.602 + seps * 0.225 + decimals + currency) * 1.04).toFixed(3);
});
</script>

<template>
  <span v-if="big && parts" class="money big figure" :class="toneClass">
    <span class="sr-only">{{ label }}</span>
    <span class="fit" aria-hidden="true" :style="{ '--w': fitWidth }">
      <span v-if="signed && parts.sign" class="sign">{{ parts.sign }}</span>{{ parts.int }}<span class="dec">,{{ parts.dec }}</span><span class="cur"> €</span>
    </span>
  </span>
  <span v-else class="money num" :class="[toneClass, { long: label.length > 18 }]">{{ label }}</span>
</template>

<style scoped>
.big {
  display: block;
  container-type: inline-size;
  line-height: 1;
}
.fit {
  display: inline-block;
  white-space: nowrap;
  /* WebView sin unidades de contenedor: aproximación con el ancho de la ventana */
  font-size: min(1em, calc((100vw - 64px) / var(--w)));
  font-size: min(1em, calc(100cqi / var(--w)));
}
.sign {
  margin-right: 0.04em;
}
/* Intl separa el € con espacio duro: la cifra es una sola palabra. break-word no cambia su ancho mínimo
   (se maqueta igual que con nowrap) pero, si un importe absurdo no cabe en su caja, parte en vez de desbordar. */
.money.num {
  white-space: normal;
  overflow-wrap: break-word;
}
/* Importes absurdos (≥ 10.000 millones): pueden partirse por cualquier punto, así una tabla o una columna
   estrecha puede encogerlos. Los importes normales no cambian. */
.money.num.long {
  overflow-wrap: anywhere;
}
.dec,
.cur {
  font-size: 0.5em;
  font-weight: 600;
  letter-spacing: 0;
}
.dec {
  vertical-align: 0.72em;
  margin-left: 0.02em;
}
.cur {
  margin-left: 0.08em;
}
</style>
