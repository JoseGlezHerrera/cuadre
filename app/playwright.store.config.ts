import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

/** Solo para generar las capturas de la tienda: npm run store:screenshots */
export default defineConfig({
  ...base,
  testDir: "./scripts",
  testMatch: "store-screenshots.spec.ts",
  projects: undefined,
  retries: 0,
  reporter: [["list"]],
});
