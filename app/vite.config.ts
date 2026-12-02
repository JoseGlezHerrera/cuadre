import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import vue from "@vitejs/plugin-vue";
import { defineConfig, type Plugin } from "vite";

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };

/**
 * Genera licenses.json con los paquetes de node_modules que acaban dentro del bundle (más las
 * fuentes, que entran como recursos). Así la pantalla de licencias nunca se queda desactualizada.
 */
function thirdPartyLicenses(extra: string[]): Plugin {
  const nm = resolve(__dirname, "node_modules");
  const pkgDirOf = (id: string): string | null => {
    const clean = id.replace(/^\0/, "").split("?")[0];
    const i = clean.lastIndexOf("/node_modules/");
    if (i < 0) return null;
    const rest = clean.slice(i + "/node_modules/".length).split("/");
    const name = rest[0].startsWith("@") ? `${rest[0]}/${rest[1]}` : rest[0];
    return join(clean.slice(0, i), "node_modules", name);
  };
  const read = (dir: string) => {
    const p = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { name: string; version: string; license?: string };
    const file = readdirSync(dir).find((f) => /^(licen[cs]e|copying)(\.md|\.txt)?$/i.test(f));
    return { name: p.name, version: p.version, license: p.license ?? "Desconocida", text: file ? readFileSync(join(dir, file), "utf8") : "" };
  };
  return {
    name: "third-party-licenses",
    apply: "build",
    generateBundle(_, bundle) {
      const dirs = new Set(extra.map((e) => join(nm, e)));
      for (const out of Object.values(bundle)) {
        if (out.type !== "chunk") continue;
        for (const id of Object.keys(out.modules)) {
          const d = pkgDirOf(id);
          if (d && existsSync(join(d, "package.json"))) dirs.add(d);
        }
      }
      const list = [...dirs].filter((d) => existsSync(join(d, "package.json"))).map(read).sort((a, b) => a.name.localeCompare(b.name));
      this.emitFile({ type: "asset", fileName: "licenses.json", source: JSON.stringify(list) });
    },
  };
}

export default defineConfig({
  // Rutas relativas: el mismo build sirve para Capacitor (https://localhost/) y para GitHub Pages (/<repo>/app/)
  base: "./",
  plugins: [vue(), thirdPartyLicenses(["@fontsource-variable/bricolage-grotesque", "@fontsource-variable/onest"])],
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  server: {
    // PRIVACY.md vive en la raíz del repositorio y se incluye en la app
    fs: { allow: [dirname(__dirname)] },
  },
  build: {
    target: "es2020",
    sourcemap: false, // no se publican mapas de código
    assetsInlineLimit: 0, // fuentes y demás como archivos: CSP sin data: para fuentes
  },
});
