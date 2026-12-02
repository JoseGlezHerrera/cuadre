/**
 * «Compartir → Cuadre» en Android: el plugin nativo (native/android/ShareIntentPlugin.java) lee el archivo
 * que otra app comparte y lo entrega aquí. Lo que llega del sistema se valida igual que un archivo elegido
 * a mano: nombre limpio, tamaño acotado y contenido decidido por el importador, nunca por el tipo MIME.
 */
import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { ImportError, MAX_FILE_BYTES, cleanText, type InputFile } from "../core/import/bytes";

interface SharedPayload {
  name: string;
  mimeType: string;
  data: string; // base64
}
interface ShareIntentPlugin {
  addListener(event: "fileReceived", fn: (f: SharedPayload) => void): Promise<PluginListenerHandle>;
  addListener(event: "fileError", fn: (e: { message: string }) => void): Promise<PluginListenerHandle>;
}

const ShareIntent = registerPlugin<ShareIntentPlugin>("ShareIntent");

const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

/** Lo que manda el plugin → archivo para el importador. Lanza ImportError si no es válido. */
export function decodeSharedFile(payload: unknown): InputFile {
  const p = payload as Partial<SharedPayload> | null;
  if (!p || typeof p.data !== "string" || !BASE64_RE.test(p.data) || p.data.length % 4 !== 0) {
    throw new ImportError("No se pudo leer el archivo compartido.");
  }
  // Base64: 4 caracteres por cada 3 bytes
  if (p.data.length > Math.ceil(MAX_FILE_BYTES / 3) * 4) {
    throw new ImportError("El archivo pesa más de 10 MB: no parece un export de movimientos.");
  }
  const bin = atob(p.data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  // Solo el nombre, sin rutas
  const name = cleanText(typeof p.name === "string" ? p.name : "", 200).split(/[\\/]/).pop() || "archivo-compartido";
  return { name, bytes };
}

/**
 * Escucha archivos compartidos con la app (solo en Android). `onFile` recibe una función que devuelve los
 * bytes, para que sus errores se muestren igual que los de cualquier importación.
 */
export async function listenForSharedFiles(
  onFile: (read: () => Promise<InputFile>) => void,
  onError: (message: string) => void,
): Promise<() => void> {
  if (Capacitor.getPlatform() !== "android") return () => undefined;
  const handles = await Promise.all([
    ShareIntent.addListener("fileReceived", (f) => onFile(async () => decodeSharedFile(f))),
    ShareIntent.addListener("fileError", (e) => onError(typeof e?.message === "string" ? e.message : "No se pudo leer el archivo compartido.")),
  ]);
  return () => handles.forEach((h) => void h.remove());
}
