/** Tipos del dominio. Los importes se guardan como string decimal exacto ("-148.84"). */
import { emptyMarketSettings, type MarketSettings } from "./market/types";
import type { InvestmentPlan } from "./plans/plans";

export type Kind = "gasto" | "ingreso" | "interno" | "inversion" | "otro";

/**
 * Operación canónica: qué pasó, venga del banco que venga. Cada importador traduce sus códigos
 * (CARD_TRANSACTION, «TRANSFER INMEDIATA», la columna que elijas en un CSV...) a una de estas, y el resto
 * de la app (resumen, Renta, cartera, simulador) solo mira esto: nunca el formato de origen.
 */
export const OPS = [
  "card", // pago con tarjeta (en positivo, una devolución)
  "cash", // cajero: retirada (−) o ingreso (+) de efectivo
  "transfer_in",
  "transfer_out",
  "direct_debit", // recibo domiciliado
  "interest",
  "dividend",
  "withholding", // retención de IRPF cobrada en un movimiento aparte
  "buy",
  "sell",
  "subscription", // suscripción a una oferta (OPV): reserva o devolución de dinero, aún sin acciones
  "invest_other", // otros movimientos de inversión (operaciones corporativas, acciones regaladas...)
  "fee", // comisión
  "other",
] as const;
export type Op = (typeof OPS)[number];
export const isOp = (v: unknown): v is Op => typeof v === "string" && (OPS as readonly string[]).includes(v);

export interface Tx {
  /** Único en toda la app: Trade Republic usa su transaction_id; el resto, «origen:hash» del contenido. */
  id: string;
  source: string; // tr | caixabank | csv | demo
  account: string; // «Trade Republic», «CaixaBank ···7462», el nombre que diste a un formato CSV
  ts: string; // ISO 8601 UTC
  date: string; // YYYY-MM-DD
  op: Op;
  recurring: boolean; // compra periódica: plan de inversión, saveback, redondeo
  sourceType: string; // código o concepto original del banco, tal cual (para mostrarlo)
  name: string;
  description: string;
  amount: string | null;
  fee: string | null;
  tax: string | null;
  currency: string;
  balance: string | null; // saldo de la cuenta tras el movimiento, si el banco lo da
  symbol: string; // ISIN
  shares: string | null;
  price: string | null;
  assetClass: string;
  counterpartyName: string;
  counterpartyIban: string;
  mccCode: string;
  // Derivados
  kind: Kind;
  category: string;
  categoryLocked: boolean; // editada a mano: la reclasificación no la toca
}

/** Lo que entrega un importador: el movimiento canónico, aún sin clasificar. */
export type RawTx = Omit<Tx, "kind" | "category" | "categoryLocked">;

export interface Rule {
  pattern: string; // nombre del comercio (match por igualdad o contenido)
  category: string;
}

export interface PriceEntry {
  symbol: string;
  price: string;
  updatedAt: string;
}

export type DateOrder = "dmy" | "mdy" | "ymd";
export type DecimalMark = "," | ".";

/** Columnas de un formato CSV/Excel genérico (índices desde 0; null = no hay). */
export interface ProfileColumns {
  date: number;
  description: number;
  amount: number | null; // importe con signo...
  debit: number | null; // ...o cargos y abonos en columnas separadas
  credit: number | null;
  balance: number | null;
  currency: number | null;
}

/** Formato de un banco que el usuario enseñó a leer una vez; se reconoce solo la próxima vez. */
export interface ImportProfile {
  id: string; // firma del formato: mismas cabeceras (y separador) → mismo perfil
  name: string; // cuenta o banco, lo pone el usuario
  headerRow: number; // fila de cabeceras (−1: el archivo no tiene)
  columns: ProfileColumns;
  dateOrder: DateOrder;
  decimal: DecimalMark;
  createdAt: string;
}

/** Lo que Cuadre recuerda de cada cuenta: cuándo la importaste por última vez y si quieres que te lo recuerde. */
export interface AccountPref {
  account: string;
  lastImportAt: string | null; // ISO; última vez que importaste un archivo con movimientos de esta cuenta
  remind: boolean; // aviso local si pasan `remindDays` días sin importarla
  remindDays: number;
}

export interface Settings {
  ownIbans: string[];
  ownNames: string[];
  reviewedAccounts: boolean; // el usuario ya revisó qué cuentas son suyas
  sellFee: string; // comisión del bróker por venta, en € (TR: 1 €; 2 € con Direct Price)
  importProfiles: ImportProfile[];
  accountPrefs: AccountPref[];
  /** Cotizaciones en línea (apagadas por defecto) y los valores que corregiste a mano. */
  market: MarketSettings;
}

export const DEFAULT_SELL_FEE = "1";

export const DATA_VERSION = 2;

export interface AppData {
  version: 2;
  transactions: Tx[];
  rules: Rule[];
  prices: PriceEntry[];
  settings: Settings;
  /** Planes de inversión (sus compras estimadas van en `transactions`, con origen «plan»). */
  plans: InvestmentPlan[];
}

export const emptyData = (): AppData => ({
  version: 2,
  transactions: [],
  rules: [],
  prices: [],
  settings: {
    ownIbans: [],
    ownNames: [],
    reviewedAccounts: false,
    sellFee: DEFAULT_SELL_FEE,
    importProfiles: [],
    accountPrefs: [],
    market: emptyMarketSettings(),
  },
  plans: [],
});
