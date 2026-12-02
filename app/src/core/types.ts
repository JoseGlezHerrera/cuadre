/** Tipos del dominio. Los importes se guardan como string decimal exacto ("-148.84"). */

export type Kind = "gasto" | "ingreso" | "interno" | "inversion" | "otro";

export interface Tx {
  id: string; // transaction_id de Trade Republic
  ts: string; // ISO 8601 UTC
  date: string; // YYYY-MM-DD
  accountType: string;
  trCategory: string; // CASH / TRADING
  type: string; // CARD_TRANSACTION, BUY, ...
  assetClass: string;
  name: string;
  symbol: string; // ISIN
  shares: string | null;
  price: string | null;
  amount: string | null;
  fee: string | null;
  tax: string | null;
  currency: string;
  description: string;
  counterpartyName: string;
  counterpartyIban: string;
  mccCode: string;
  // Derivados
  kind: Kind;
  category: string;
  categoryLocked: boolean; // editada a mano: la reclasificación no la toca
}

export interface Rule {
  pattern: string; // nombre del comercio (match por igualdad o contenido)
  category: string;
}

export interface PriceEntry {
  symbol: string;
  price: string;
  updatedAt: string;
}

export interface Settings {
  ownIbans: string[];
  ownNames: string[];
  reviewedAccounts: boolean; // el usuario ya revisó qué cuentas son suyas
  sellFee: string; // comisión del bróker por venta, en € (TR: 1 €; 2 € con Direct Price)
}

export const DEFAULT_SELL_FEE = "1";

export interface AppData {
  version: 1;
  transactions: Tx[];
  rules: Rule[];
  prices: PriceEntry[];
  settings: Settings;
}

export const emptyData = (): AppData => ({
  version: 1,
  transactions: [],
  rules: [],
  prices: [],
  settings: { ownIbans: [], ownNames: [], reviewedAccounts: false, sellFee: DEFAULT_SELL_FEE },
});
