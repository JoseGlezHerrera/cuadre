import Big from "big.js";

// Precisión de sobra para importes y fracciones de acciones; redondeo comercial.
Big.DP = 20;
Big.RM = Big.roundHalfUp;

export { Big };
export const ZERO = new Big(0);

export const big = (v: string | null | undefined): Big => (v ? new Big(v) : ZERO);

/** Redondea a céntimos y devuelve number (solo para mostrar). */
export const toEur = (v: Big): number => Number(v.round(2).toString());

export const sum = (values: Big[]): Big => values.reduce((a, b) => a.plus(b), ZERO);

/** amount + fee + tax: el efecto real del movimiento en el saldo (TR los da con signo). */
export const cashDelta = (t: { amount: string | null; fee: string | null; tax: string | null }): Big =>
  big(t.amount).plus(big(t.fee)).plus(big(t.tax));

export const DECIMAL_RE = /^-?\d{1,15}(\.\d{1,12})?$/;
