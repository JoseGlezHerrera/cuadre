import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

/** Solo para generar las imágenes del README (docs/assets): npx playwright test -c playwright.readme.config.ts */
export default defineConfig({
  ...base,
  testDir: "./scripts",
  testMatch: "readme-screenshots.spec.ts",
  projects: undefined,
  retries: 0,
  reporter: [["list"]],
  use: {
    ...base.use,
    // Los campos de fecha toman el formato del idioma del sistema: así salen como en un móvil en español (01/03/2026)
    launchOptions: { env: { ...process.env, LANG: "es_ES.UTF-8", LC_ALL: "es_ES.UTF-8", LANGUAGE: "es_ES" } },
  },
});
