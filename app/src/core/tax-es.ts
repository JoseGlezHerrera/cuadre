/**
 * IRPF español: base del ahorro (residentes en territorio común, ejercicios 2025 y siguientes).
 *
 * Escala del ahorro (estatal + autonómica, art. 66 y 76 LIRPF):
 *   hasta 6.000 € → 19 % · 6.000–50.000 € → 21 % · 50.000–200.000 € → 23 %
 *   200.000–300.000 € → 27 % · más de 300.000 € → 30 %
 *
 * Integración y compensación (art. 49 LIRPF):
 *   - Rendimientos del capital mobiliario (intereses, dividendos) se compensan entre sí.
 *   - Ganancias y pérdidas patrimoniales por transmisión se compensan entre sí.
 *   - Si uno de los dos saldos es negativo, compensa el positivo del otro con el límite del 25 %.
 *   - Lo que no se compensa pasa a los 4 años siguientes (aquí se informa, no se arrastra).
 */
import { Big, ZERO } from "./money";

export const SAVINGS_BRACKETS: readonly { upTo: number | null; rate: string }[] = [
  { upTo: 6_000, rate: "0.19" },
  { upTo: 50_000, rate: "0.21" },
  { upTo: 200_000, rate: "0.23" },
  { upTo: 300_000, rate: "0.27" },
  { upTo: null, rate: "0.30" },
];

/** Cuota íntegra (estatal + autonómica) sobre una base liquidable del ahorro. */
export function savingsTax(base: Big): Big {
  if (base.lte(0)) return ZERO;
  let tax = ZERO;
  let prev = ZERO;
  for (const b of SAVINGS_BRACKETS) {
    const top = b.upTo === null ? base : Big(Math.min(b.upTo, Number.MAX_SAFE_INTEGER));
    const slice = (base.lt(top) ? base : top).minus(prev);
    if (slice.gt(0)) tax = tax.plus(slice.times(b.rate));
    if (b.upTo === null || base.lte(top)) break;
    prev = top;
  }
  return tax.round(2);
}

/** Tipo marginal y cuánto falta para el siguiente tramo, para una base dada. */
export function marginal(base: Big): { rate: number; toNext: number | null } {
  const b = base.lt(0) ? ZERO : base;
  for (const br of SAVINGS_BRACKETS) {
    if (br.upTo === null || b.lt(br.upTo)) {
      return { rate: Number(br.rate), toNext: br.upTo === null ? null : Number(Big(br.upTo).minus(b).round(2).toString()) };
    }
  }
  return { rate: 0.3, toNext: null };
}

export interface SavingsParts {
  rcm: Big; // saldo neto de intereses + dividendos (íntegros)
  gains: Big; // saldo neto de ganancias y pérdidas patrimoniales computables
}

export interface SavingsBase {
  base: Big;
  /** Pérdidas patrimoniales que no se han podido compensar este año (a declarar para los 4 siguientes). */
  pendingLosses: Big;
  /** Saldo negativo de rendimientos no compensado. */
  pendingRcm: Big;
}

export function savingsBase({ rcm, gains }: SavingsParts): SavingsBase {
  if (rcm.gte(0) && gains.gte(0)) return { base: rcm.plus(gains), pendingLosses: ZERO, pendingRcm: ZERO };
  if (gains.lt(0) && rcm.gt(0)) {
    const offset = minBig(gains.abs(), rcm.times("0.25"));
    return { base: rcm.minus(offset), pendingLosses: gains.abs().minus(offset), pendingRcm: ZERO };
  }
  if (rcm.lt(0) && gains.gt(0)) {
    const offset = minBig(rcm.abs(), gains.times("0.25"));
    return { base: gains.minus(offset), pendingLosses: ZERO, pendingRcm: rcm.abs().minus(offset) };
  }
  return { base: ZERO, pendingLosses: gains.lt(0) ? gains.abs() : ZERO, pendingRcm: rcm.lt(0) ? rcm.abs() : ZERO };
}

const minBig = (a: Big, b: Big) => (a.lt(b) ? a : b);
