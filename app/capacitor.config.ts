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
    // Recordatorios para importar: icono de la barra de estado con el símbolo de la app y el azul de la marca
    LocalNotifications: {
      smallIcon: "ic_stat_cuadre",
      iconColor: "#0B4F8A",
    },
    SystemBars: {
      insetsHandling: "css",
      style: "DEFAULT",
      initialViewportFitValueHint: "cover",
    },
  },
};

export default config;
