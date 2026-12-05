/**
 * Puente con el plugin nativo de cotizaciones (native/android/MarketDataPlugin.java). La clave de EODHD se
 * escribe en un cuadro nativo de Android, se guarda cifrada con el Keystore y nunca llega a esta parte web:
 * aquí solo se pide «precios de NVDA.US», y es el plugin el que añade la clave y hace la petición a una
 * lista cerrada de direcciones (eodhd.com y el BCE), siempre por HTTPS.
 *
 * En el navegador no hay plugin: las cotizaciones en línea no están disponibles. Las pruebas E2E instalan un
 * transporte simulado (window.__CUADRE_MARKET_FAKE__) que solo se mira en el servidor local de pruebas
 * (http://localhost): ni en Android ni en la web publicada.
 */
import { Capacitor, registerPlugin } from "@capacitor/core";
import { isObj } from "../core/market/schema";
import { MarketError, type MarketErrorKind, type MarketRequest, type MarketResponse, type MarketTransport } from "../core/market/types";

export interface KeyResult {
  saved: boolean;
  /** Respuesta de la cuenta del proveedor al comprobar la clave (solo la cuota; sin nombre ni correo). */
  account?: unknown;
  error?: "format" | "unauthorized" | "cancelled" | "offline" | "storage";
}

interface MarketDataPlugin {
  status(): Promise<{ hasKey: boolean }>;
  promptKey(): Promise<KeyResult>;
  clearKey(): Promise<void>;
  request(opts: { endpoint: string; args: Record<string, unknown> }): Promise<{ status: number; body: string }>;
}

export interface MarketBinding {
  transport: MarketTransport;
  hasKey(): Promise<boolean>;
  promptKey(): Promise<KeyResult>;
  clearKey(): Promise<void>;
}

const CODES: Record<string, MarketErrorKind> = {
  NO_KEY: "no-key",
  TIMEOUT: "timeout",
  OFFLINE: "offline",
  NETWORK: "offline",
  INVALID_REQUEST: "bad-response",
  TOO_BIG: "bad-response",
};

const MESSAGES: Partial<Record<MarketErrorKind, string>> = {
  "no-key": "Falta la clave de EODHD. Añádela en Ajustes → Cotizaciones en línea.",
  timeout: "El proveedor de cotizaciones no ha respondido a tiempo. Se volverá a intentar.",
  offline: "Sin conexión: se muestran los últimos precios guardados.",
  "bad-response": "Petición de cotizaciones no válida.",
  server: "No se pudo pedir la cotización. Se volverá a intentar más tarde.",
};

function toMarketError(e: unknown): MarketError {
  if (e instanceof MarketError) return e;
  const code = isObj(e) && typeof e.code === "string" ? e.code : "";
  const kind = CODES[code] ?? "server";
  return new MarketError(kind, MESSAGES[kind] ?? MESSAGES.server!);
}

/** Petición → argumentos del plugin (el plugin vuelve a validarlo todo antes de construir la URL). */
export function pluginArgs(req: MarketRequest): { endpoint: string; args: Record<string, unknown> } {
  switch (req.endpoint) {
    case "eodhd.realtime":
      return { endpoint: req.endpoint, args: { codes: [...req.codes] } };
    case "eodhd.eod":
      return { endpoint: req.endpoint, args: { code: req.code, from: req.from, to: req.to } };
    case "eodhd.search":
      return { endpoint: req.endpoint, args: { query: req.query, limit: req.limit } };
    case "eodhd.user":
      return { endpoint: req.endpoint, args: {} };
    case "eodhd.intraday":
      return { endpoint: req.endpoint, args: { code: req.code, from: req.from, to: req.to } };
    case "ecb.fx":
      return { endpoint: req.endpoint, args: req.last ? { currencies: [...req.currencies], last: req.last } : { currencies: [...req.currencies] } };
  }
}

function bind(p: MarketDataPlugin): MarketBinding {
  return {
    transport: {
      async request(req: MarketRequest): Promise<MarketResponse> {
        try {
          const r = await p.request(pluginArgs(req));
          if (!isObj(r) || typeof r.status !== "number" || typeof r.body !== "string") throw new MarketError("bad-response", "Respuesta no válida");
          return { status: r.status, body: r.body };
        } catch (e) {
          throw toMarketError(e);
        }
      },
    },
    async hasKey() {
      try {
        const r = await p.status();
        return isObj(r) && r.hasKey === true;
      } catch {
        return false;
      }
    },
    async promptKey() {
      const r = await p.promptKey();
      return isObj(r) ? (r as unknown as KeyResult) : { saved: false, error: "storage" };
    },
    clearKey: () => p.clearKey(),
  };
}

/** Solo en el servidor local de las pruebas (la web publicada nunca mira el simulado). */
const isLocalTest = () => typeof location !== "undefined" && location.protocol === "http:" && ["localhost", "127.0.0.1"].includes(location.hostname);

/** El plugin nativo en Android; el simulado de las pruebas en local; si no, null (no disponible). */
export function createMarketBinding(): MarketBinding | null {
  if (Capacitor.getPlatform() === "android") return bind(registerPlugin<MarketDataPlugin>("MarketData"));
  const fake = isLocalTest() ? (globalThis as { __CUADRE_MARKET_FAKE__?: unknown }).__CUADRE_MARKET_FAKE__ : undefined;
  if (isObj(fake) && ["status", "promptKey", "clearKey", "request"].every((k) => typeof fake[k] === "function")) {
    return bind(fake as unknown as MarketDataPlugin);
  }
  return null;
}
