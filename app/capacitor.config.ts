import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.joseglezherrera.cuadre",
  appName: "Cuadre",
  webDir: "dist",
  // La consola del WebView solo se reenvía a logcat en builds de depuración (nunca en release)
  loggingBehavior: "debug",
  android: {
    allowMixedContent: false,
    captureInput: false,
    // Sin fijar webContentsDebuggingEnabled: Capacitor lo activa solo en builds debuggable
    // (inspeccionable desde chrome://inspect al desarrollar) y lo desactiva en release.
  },
  plugins: {
    SystemBars: {
      insetsHandling: "css",
      style: "DEFAULT",
      initialViewportFitValueHint: "cover",
    },
  },
};

export default config;
