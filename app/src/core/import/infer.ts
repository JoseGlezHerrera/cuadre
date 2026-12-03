/**
 * Extractos bancarios sin código de operación (CaixaBank, CSV de cualquier banco): la operación se
 * deduce del concepto, con reglas conservadoras. Lo que no se reconoce no se inventa: queda como «other»
 * (se clasifica por el signo) y el importador lo avisa.
 */
import type { Op } from "../types";
import { cleanText } from "./bytes";

const upper = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase();

export interface Inferred {
  op: Op;
  known: boolean; // false: el concepto no dice qué operación es
}

/**
 * @param hasCounterparty el banco da un nombre aparte del concepto (CaixaBank: «Más datos»). Sin él, un
 *   cargo con un concepto que no es una operación conocida es casi siempre el nombre de un comercio.
 */
export function inferOp(concept: string, amount: number, hasCounterparty: boolean): Inferred {
  const c = upper(concept);
  const known = (op: Op): Inferred => ({ op, known: true });
  const signed = (inbound: Op, outbound: Op): Inferred => known(amount >= 0 ? inbound : outbound);
  if (/\bBIZUM\b/.test(c)) return signed("transfer_in", "transfer_out");
  // «TRANSF.», «TRANSFER INMEDIATA», «TRANSFERENCIA A...», «TRASPASO», «TRF»; no «TRANSFORMACIONES SL»
  if (/^(TRANSF(ER(ENCIA)?)?\b|TRASPASO\b|TRF\b)|\bTRANSFERENCIA\b/.test(c)) return signed("transfer_in", "transfer_out");
  if (amount > 0 && /\b(NOMINA|PENSION|PRESTACION)\b/.test(c)) return known("transfer_in");
  if (/^(RECIBO|ADEUDO|CARGO RECIBO|CARGO DOMICILIADO|DOMICILIACION)\b|\bRECIBO\b|\bADEUDO SEPA\b/.test(c)) return known("direct_debit");
  if (/\b(REINTEGRO|CAJERO|ATM|RETIRADA (DE )?EFECTIVO|DISPOSICION (DE )?EFECTIVO|INGRESO (EN |DE )?EFECTIVO)\b/.test(c)) return known("cash");
  if (amount < 0 && /\b(RETENCION|RETENC|IRPF)\b/.test(c)) return known("withholding");
  // Intereses cobrados; los pagados (descubierto, aplazamiento) son un coste
  if (/\bINTERES(ES)?\b/.test(c)) return known(amount > 0 ? "interest" : "fee");
  // Compras antes que comisiones: Santander termina sus pagos con tarjeta en «..., COMISION 0,00»
  if (/^(COMPRA|PAGO)\b.*\bTARJ|^PAGO MOVIL\b|^(COMPRA|PAGO) EN\b|^CARD PAYMENT\b/.test(c)) return known("card");
  if (/^COMISION(ES)?\b|\bCOMISION(ES)? (DE |POR )?(MANTENIMIENTO|ADMINISTRACION|SERVICIO|DESCUBIERTO|RECLAMACION|EMISION|TRANSFERENCIA)|^CUOTA (TARJETA|MANTENIMIENTO|ANUAL)\b|\bMANTENIMIENTO (DE )?CUENTA\b/.test(c)) return known("fee");
  if (!hasCounterparty && /\bDEVOLUCION\b/.test(c)) return known("card");
  // Sin ordenante ni beneficiario, un cargo cuyo concepto no es una operación es el nombre de un comercio
  if (!hasCounterparty && amount < 0) return known("card");
  return { op: "other", known: false };
}

/**
 * Nombre del comercio a partir del concepto de un pago con tarjeta: sin prefijos de la operación
 * («COMPRA TARJ. 5402XXXXXXXX1234»), del TPV («CRV*», «PAYPAL *») ni números de tarjeta.
 */
export function cleanMerchant(concept: string): string {
  let s = cleanText(concept);
  s = s.replace(/^(COMPRA|PAGO)( CON)? TARJ(ETA|\.)?\s*/i, "");
  s = s.replace(/^(PAGO MOVIL|COMPRA|PAGO)( EN)?\s+/i, "");
  s = s.replace(/\b\d{4}\s?[X*•]{4}\s?[X*•]{4}\s?\d{4}\b/gi, "");
  // Cola de Santander y otros: «..., TARJETA 1234XXXXXXXX5678 , COMISION 0,00» o «..., TARJ. :*5678»
  s = s.replace(/,?\s*TARJ(ETA|\.)?\s*:?\s*[*•]?[\dX*•\s]*(,\s*COMISION\s+[\d.,]+)?\s*$/i, "");
  // Prefijos de pasarelas y TPV («CRV*FARMACIA», «PAYPAL *NETFLIX»): el comercio es lo que va detrás
  s = s.replace(/^(CRV|PAYPAL|PYPL|SQ|SUMUP|ZTL|IZ|SP|TST)\s*\*\s*/i, "");
  return cleanText(s) || cleanText(concept);
}

/** IBAN con su dígito de control comprobado (mod 97), sin espacios; null si no es válido. */
export function validIban(raw: string): string | null {
  const s = raw.replace(/\s+/g, "").toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(s)) return null;
  const moved = s.slice(4) + s.slice(0, 4);
  let rem = 0;
  for (const ch of moved) {
    const v = /\d/.test(ch) ? ch : String(ch.charCodeAt(0) - 55);
    for (const d of v) rem = (rem * 10 + Number(d)) % 97;
  }
  return rem === 1 ? s : null;
}

/** Dígito de control de una cuenta española (CCC): pesos 1, 2, 4, 8, 5, 10, 9, 7, 3, 6 módulo 11. */
function cccDigit(ten: string): number {
  const w = [1, 2, 4, 8, 5, 10, 9, 7, 3, 6];
  const d = 11 - ([...ten].reduce((s, c, i) => s + Number(c) * w[i], 0) % 11);
  return d === 11 ? 0 : d === 10 ? 1 : d;
}

/**
 * IBAN español a partir de entidad, oficina y número de cuenta (Norma 43 no trae los dígitos de control:
 * se calculan). null si los datos no son dígitos.
 */
export function ibanFromCcc(entity: string, office: string, account: string): string | null {
  if (!/^\d{4}$/.test(entity) || !/^\d{4}$/.test(office) || !/^\d{10}$/.test(account)) return null;
  const dc = `${cccDigit(`00${entity}${office}`)}${cccDigit(account)}`;
  const bban = `${entity}${office}${dc}${account}`;
  let rem = 0;
  for (const ch of `${bban}142800`) rem = (rem * 10 + Number(ch)) % 97; // «ES00» al final: E=14, S=28
  return validIban(`ES${String(98 - rem).padStart(2, "0")}${bban}`);
}
