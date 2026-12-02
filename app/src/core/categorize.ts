/** Clasificación de movimientos: tipo (kind) y categoría. */
import type { Kind, RawTx, Rule, Settings } from "./types";
import { cashDelta } from "./money";

export const SPEND_CATEGORIES = [
  "Supermercado",
  "Restauración",
  "Compras",
  "Transporte",
  "Hogar y suministros",
  "Suscripciones y digital",
  "Salud",
  "Ocio",
  "Deporte",
  "Viajes",
  "Tecnología",
  "Efectivo",
  "Comisiones",
  "Transferencias",
  "Otros",
] as const;

export const INCOME_CATEGORIES = ["Nómina e ingresos", "Intereses", "Dividendos", "Otros ingresos"] as const;

export const ALL_CATEGORIES: readonly string[] = [...SPEND_CATEGORIES, ...INCOME_CATEGORIES, "Inversión", "Interno"];

export const isValidCategory = (c: string): boolean => ALL_CATEGORIES.includes(c);

// MCC (Merchant Category Code) → categoría. Rangos inclusivos.
const MCC_RANGES: [number, number, string][] = [
  [3000, 3350, "Viajes"], // aerolíneas
  [3351, 3500, "Transporte"], // alquiler de coches
  [3501, 3999, "Viajes"], // hoteles
  [4000, 4199, "Transporte"],
  [4511, 4582, "Viajes"],
  [4722, 4722, "Viajes"],
  [4784, 4784, "Transporte"], // peajes
  [4812, 4816, "Suscripciones y digital"], // telecom
  [4899, 4899, "Suscripciones y digital"], // TV / streaming
  [4900, 4900, "Hogar y suministros"],
  [5200, 5261, "Hogar y suministros"],
  [5300, 5311, "Compras"],
  [5331, 5331, "Compras"],
  [5411, 5499, "Supermercado"],
  [5511, 5599, "Transporte"], // incluye gasolineras 5541/5542
  [5600, 5699, "Compras"], // ropa
  [5712, 5719, "Hogar y suministros"],
  [5722, 5722, "Tecnología"],
  [5732, 5735, "Tecnología"],
  [5811, 5814, "Restauración"],
  [5815, 5818, "Suscripciones y digital"],
  [5912, 5912, "Salud"],
  [5940, 5941, "Deporte"],
  [5942, 5999, "Compras"],
  [6010, 6011, "Efectivo"],
  [7011, 7011, "Viajes"],
  [7230, 7299, "Compras"],
  [7832, 7841, "Ocio"],
  [7900, 7996, "Ocio"],
  [7997, 7997, "Deporte"],
  [7998, 7999, "Ocio"],
  [8011, 8099, "Salud"],
];

// Palabras clave (palabra completa) en el nombre del comercio; prioridad sobre el MCC.
const KEYWORDS: [string, string][] = [
  ["MERCADONA", "Supermercado"],
  ["HIPERDINO", "Supermercado"],
  ["SUPERDINO", "Supermercado"],
  ["SPAR", "Supermercado"],
  ["LIDL", "Supermercado"],
  ["ALDI", "Supermercado"],
  ["CARREFOUR", "Supermercado"],
  ["ALCAMPO", "Supermercado"],
  ["NETFLIX", "Suscripciones y digital"],
  ["SPOTIFY", "Suscripciones y digital"],
  ["DISNEY PLUS", "Suscripciones y digital"],
  ["HBO MAX", "Suscripciones y digital"],
  ["CLAUDE.AI", "Suscripciones y digital"],
  ["OPENAI", "Suscripciones y digital"],
  ["STEAM", "Ocio"],
  ["GLOVO", "Restauración"],
  ["JUST EAT", "Restauración"],
  ["UBER EATS", "Restauración"],
  ["UBER", "Transporte"],
  ["CABIFY", "Transporte"],
  ["SHELL", "Transporte"],
  ["CEPSA", "Transporte"],
  ["REPSOL", "Transporte"],
  ["AMAZON", "Compras"],
  ["AMZN", "Compras"],
  ["ENDESA", "Hogar y suministros"],
  ["NATURGY", "Hogar y suministros"],
  ["IBERDROLA", "Hogar y suministros"],
  // Genéricas: ayudan con bancos que no dan el código MCC del comercio (CaixaBank, CSV de otros bancos)
  ["SUPERMERCADO", "Supermercado"],
  ["SUPERMERCADOS", "Supermercado"],
  ["FARMACIA", "Salud"],
  ["GASOLINERA", "Transporte"],
  ["ESTACION DE SERVICIO", "Transporte"],
  ["PARKING", "Transporte"],
  ["RESTAURANTE", "Restauración"],
  ["CAFETERIA", "Restauración"],
  ["GOOGLE", "Suscripciones y digital"],
  ["APPLE.COM", "Suscripciones y digital"],
  ["ANTHROPIC", "Suscripciones y digital"],
];

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const KEYWORD_RES: [RegExp, string][] = KEYWORDS.map(([kw, cat]) => [
  new RegExp(`(^|[^A-Z0-9])${escapeRe(kw)}([^A-Z0-9]|$)`),
  cat,
]);

export function categoryFromMcc(mcc: string): string | null {
  if (!/^\d{4}$/.test(mcc)) return null;
  const code = Number(mcc);
  for (const [lo, hi, cat] of MCC_RANGES) if (code >= lo && code <= hi) return cat;
  return null;
}

export function categoryFromKeywords(name: string): string | null {
  const upper = name.toUpperCase();
  for (const [re, cat] of KEYWORD_RES) if (re.test(upper)) return cat;
  return null;
}

export const normIban = (s: string) => s.replace(/\s/g, "").toUpperCase();
export const normName = (s: string) => s.trim().replace(/\s+/g, " ").toUpperCase();

export function isOwnCounterparty(name: string, iban: string, settings: Settings): boolean {
  const i = normIban(iban);
  const n = normName(name);
  return (!!i && settings.ownIbans.some((x) => normIban(x) === i)) || (!!n && settings.ownNames.some((x) => normName(x) === n));
}

export function merchantOf(t: Pick<RawTx, "name" | "counterpartyName" | "description">): string {
  return (t.name || t.counterpartyName || t.description || "").trim();
}

function ruleFor(merchant: string, rules: Rule[], allowed: readonly string[]): string | null {
  if (!merchant || !rules.length) return null;
  const upper = normName(merchant);
  let best: Rule | null = null;
  for (const r of rules) {
    if (!allowed.includes(r.category)) continue;
    const p = normName(r.pattern);
    if (!p) continue;
    const hit = upper === p || (p.length >= 4 && upper.includes(p));
    if (hit && (!best || p.length > normName(best.pattern).length)) best = r;
  }
  return best?.category ?? null;
}

export interface Classification {
  kind: Kind;
  category: string;
}

export function classify(t: RawTx, settings: Settings, rules: Rule[]): Classification {
  const net = cashDelta(t);
  const merchant = merchantOf(t);
  switch (t.op) {
    // Dividendos: llevan ISIN pero son ingreso
    case "dividend":
      return { kind: "ingreso", category: "Dividendos" };
    // Retención cobrada aparte: resta de lo que rindió el ahorro
    case "withholding":
      return { kind: "ingreso", category: "Intereses" };
    case "buy":
    case "sell":
    case "subscription":
    case "invest_other":
      return { kind: "inversion", category: "Inversión" };
  }
  // Cualquier otra cosa con ISIN también es inversión (como antes de la v2)
  if (t.symbol) return { kind: "inversion", category: "Inversión" };

  switch (t.op) {
    case "interest":
      return { kind: "ingreso", category: "Intereses" };
    case "transfer_in":
    case "transfer_out":
    case "direct_debit":
      if (isOwnCounterparty(t.counterpartyName, t.counterpartyIban, settings)) {
        return { kind: "interno", category: "Interno" };
      }
      if (net.gte(0)) {
        return { kind: "ingreso", category: ruleFor(merchant, rules, INCOME_CATEGORIES) ?? "Nómina e ingresos" };
      }
      return {
        kind: "gasto",
        category: ruleFor(merchant, rules, SPEND_CATEGORIES) ?? categoryFromKeywords(merchant) ?? "Transferencias",
      };
    case "fee":
      return { kind: "gasto", category: "Comisiones" };
    // Cajero: retirar e ingresar efectivo se compensan dentro de «Efectivo»
    case "cash":
      return { kind: "gasto", category: "Efectivo" };
    case "card":
      return {
        kind: "gasto",
        category:
          ruleFor(merchant, rules, SPEND_CATEGORIES) ??
          categoryFromKeywords(merchant) ??
          categoryFromMcc(t.mccCode) ??
          "Otros",
      };
  }
  // Desconocido: por signo
  if (net.lt(0)) return { kind: "gasto", category: ruleFor(merchant, rules, SPEND_CATEGORIES) ?? "Otros" };
  if (net.gt(0)) {
    return { kind: "ingreso", category: ruleFor(merchant, rules, INCOME_CATEGORIES) ?? "Otros ingresos" };
  }
  return { kind: "otro", category: "Otros" };
}

/** Categorías que tienen sentido para un kind (las que ofrece el editor). */
export function categoriesFor(kind: Kind): readonly string[] {
  if (kind === "gasto") return SPEND_CATEGORIES;
  if (kind === "ingreso") return INCOME_CATEGORIES;
  return [];
}
