/**
 * Monta la web de GitHub Pages en ../site-dist:
 *   /                 portada (site/index.html)
 *   /privacidad.html  la política, generada desde PRIVACY.md con el MISMO parser que usa la app
 *   /app/             la app web (el build de Vite, idéntico al que va dentro del APK)
 *   /404.html, /robots.txt, /.nojekyll
 * Al final comprueba que todos los enlaces e imágenes internos existen; si falta algo, falla.
 *
 * Uso: npm run build:site   (hace `vite build` antes). Node ≥ 22.18 ejecuta TypeScript directamente.
 * VITE_SITE_URL fija la URL pública (por defecto https://joseglezherrera.github.io/cuadre).
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseMarkdown, type Block, type Inline } from "../src/core/markdown.ts";

const APP = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = resolve(APP, "..");
const OUT = join(ROOT, "site-dist");

const SITE_URL = (process.env.VITE_SITE_URL || "https://joseglezherrera.github.io/cuadre").replace(/\/+$/, "");
if (!/^https:\/\/[^\s"'<>]+$/.test(SITE_URL)) throw new Error(`VITE_SITE_URL no válida: ${SITE_URL}`);
const VERSION = JSON.parse(readFileSync(join(APP, "package.json"), "utf8")).version as string;
// Ruta base del sitio («/cuadre/» en GitHub Pages, «/» con dominio propio): la 404 se sirve a cualquier
// profundidad, así que sus enlaces van con ruta absoluta desde la raíz.
const BASE_PATH = new URL(`${SITE_URL}/`).pathname;

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function inline(nodes: Inline[]): string {
  return nodes
    .map((n) => {
      if (n.t === "b") return `<strong>${esc(n.v)}</strong>`;
      if (n.t === "i") return `<em>${esc(n.v)}</em>`;
      if (n.t === "a") return `<a href="${esc(n.href)}">${esc(n.v)}</a>`; // el parser solo deja pasar https: y mailto:
      return esc(n.v);
    })
    .join("");
}
function render(blocks: Block[]): string {
  return blocks
    .map((b) => {
      if (b.type === "hr") return "<hr />";
      if (b.type === "ul") return `<ul>\n${b.items.map((i) => `  <li>${inline(i)}</li>`).join("\n")}\n</ul>`;
      return `<${b.type}>${inline(b.inline)}</${b.type}>`;
    })
    .join("\n");
}

const fill = (html: string) =>
  html
    .replaceAll("{{SITE_URL}}", SITE_URL)
    .replaceAll("{{VERSION}}", esc(VERSION))
    .replaceAll("{{YEAR}}", String(new Date().getFullYear()));

// ---------- Montaje ----------
if (!existsSync(join(APP, "dist", "index.html"))) throw new Error("Falta app/dist: ejecuta antes `vite build`.");
rmSync(OUT, { recursive: true, force: true });
mkdirSync(join(OUT, "fonts"), { recursive: true });

const index = fill(readFileSync(join(ROOT, "site", "index.html"), "utf8"));
writeFileSync(join(OUT, "index.html"), index);
const pick = (re: RegExp) => {
  const m = re.exec(index);
  if (!m) throw new Error(`No encuentro ${re} en site/index.html`);
  return m[0];
};
const header = pick(/<header class="top">[\s\S]*?<\/header>/);
const footer = pick(/<footer class="foot">[\s\S]*?<\/footer>/);
const head = (title: string, path: string, description: string) => `<!doctype html>
<html lang="es">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self'; style-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'" />
    <meta name="referrer" content="strict-origin-when-cross-origin" />
    <meta name="color-scheme" content="light dark" />
    <meta name="theme-color" media="(prefers-color-scheme: light)" content="#F3F6F9" />
    <meta name="theme-color" media="(prefers-color-scheme: dark)" content="#0D1621" />
    <title>${esc(title)}</title>
    <meta name="description" content="${esc(description)}" />
    ${path ? `<link rel="canonical" href="${SITE_URL}/${path}" />` : '<meta name="robots" content="noindex" />'}
    <link rel="icon" href="favicon.svg" type="image/svg+xml" />
    <link rel="stylesheet" href="site.css" />
  </head>
  <body>
    <a class="skip" href="#contenido">Saltar al contenido</a>
    ${header}`;

// Política: la parte en inglés (tras el separador) va marcada con lang="en" para los lectores de pantalla
const blocks = parseMarkdown(readFileSync(join(ROOT, "PRIVACY.md"), "utf8"));
const cut = blocks.findIndex((b) => b.type === "hr");
const policy =
  cut < 0 ? render(blocks) : `${render(blocks.slice(0, cut + 1))}\n<div lang="en">\n${render(blocks.slice(cut + 1))}\n</div>`;
writeFileSync(
  join(OUT, "privacidad.html"),
  `${head("Política de privacidad de Cuadre", "privacidad.html", "Cuadre no recoge ni comparte tus datos: todo se procesa en tu dispositivo.")}
    <main id="contenido" class="doc">
      <p><a class="back" href="./">Volver a Cuadre</a></p>
${policy}
    </main>
    ${footer}
  </body>
</html>
`,
);

writeFileSync(
  join(OUT, "404.html"),
  `${head("Página no encontrada · Cuadre", "", "Esta dirección no existe.")}
    <main id="contenido" class="doc">
      <h1>Esta página no existe</h1>
      <p>Puede que el enlace esté mal escrito o que la página se haya movido.</p>
      <p><a class="back" href="./">Ir a la portada de Cuadre</a></p>
    </main>
    ${footer}
  </body>
</html>
`.replace(/(href|src)="(?!https?:|mailto:|#|\/)([^"]*)"/g, (_, attr: string, ref: string) => `${attr}="${BASE_PATH}${ref.replace(/^\.\//, "")}"`),
);

writeFileSync(join(OUT, "robots.txt"), `User-agent: *\nAllow: /\n`);
writeFileSync(join(OUT, ".nojekyll"), "");
cpSync(join(ROOT, "site", "site.css"), join(OUT, "site.css"));
cpSync(join(ROOT, "site", "img"), join(OUT, "img"), { recursive: true });
cpSync(join(APP, "public", "favicon.svg"), join(OUT, "favicon.svg"));
const fonts = join(APP, "node_modules", "@fontsource-variable");
// La web usa también el eje de anchura (titulares y cifras estrechos): el archivo con todos los ejes
cpSync(join(fonts, "bricolage-grotesque", "files", "bricolage-grotesque-latin-standard-normal.woff2"), join(OUT, "fonts", "bricolage-grotesque.woff2"));
cpSync(join(fonts, "onest", "files", "onest-latin-wght-normal.woff2"), join(OUT, "fonts", "onest.woff2"));
// SIL OFL 1.1: la licencia acompaña a las fuentes
cpSync(join(fonts, "bricolage-grotesque", "LICENSE"), join(OUT, "fonts", "OFL-bricolage-grotesque.txt"));
cpSync(join(fonts, "onest", "LICENSE"), join(OUT, "fonts", "OFL-onest.txt"));
cpSync(join(APP, "dist"), join(OUT, "app"), { recursive: true });

// En la web no hay puente de Capacitor que inyectar: la copia publicada endurece la CSP y prohíbe todo
// script en línea. (El build no contiene ninguno; el APK sí necesita 'unsafe-inline' para el puente.)
const appIndex = join(OUT, "app", "index.html");
const appHtml = readFileSync(appIndex, "utf8");
const LOOSE = "script-src 'self' 'unsafe-inline';";
if (!appHtml.includes(LOOSE)) throw new Error(`No encuentro «${LOOSE}» en la CSP de la app: revisa index.html`);
writeFileSync(appIndex, appHtml.replace(/<!--[\s\S]*?-->\s*/g, "").replace(LOOSE, "script-src 'self';"));

// ---------- Comprobaciones ----------
const problems: string[] = [];
const walk = (d: string): string[] =>
  readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
const files = walk(OUT);
for (const file of files.filter((f) => f.endsWith(".html") && !f.startsWith(join(OUT, "app")))) {
  const html = readFileSync(file, "utf8");
  if (html.includes("{{")) problems.push(`${relative(OUT, file)}: queda un {{marcador}} sin rellenar`);
  for (const [, attr, value] of html.matchAll(/\s(href|src|srcset)="([^"]+)"/g)) {
    for (const raw of attr === "srcset" ? value.split(",").map((s) => s.trim().split(/\s+/)[0]) : [value]) {
      if (/^(mailto:|#)/.test(raw)) continue;
      const ref = raw.replace(/#.*$/, "") || "./"; // «./#bancos»: lo que cuenta es la página
      let local = ref;
      if (ref.startsWith(SITE_URL)) local = ref.slice(SITE_URL.length).replace(/^\//, "") || "./";
      else if (ref.startsWith(BASE_PATH)) local = ref.slice(BASE_PATH.length) || "./";
      else if (/^https?:/.test(ref)) continue;
      else if (ref.startsWith("/")) {
        problems.push(`${relative(OUT, file)}: ruta absoluta fuera del sitio ${ref}`);
        continue;
      }
      // Rutas desde la raíz del sitio (/cuadre/...) o absolutas a SITE_URL: desde site-dist; el resto, relativas al archivo
      const fromRoot = ref.startsWith(BASE_PATH) || ref.startsWith(SITE_URL);
      const target = resolve(fromRoot ? OUT : dirname(file), local);
      const path = local.endsWith("/") ? join(target, "index.html") : target;
      if (!existsSync(path)) problems.push(`${relative(OUT, file)}: enlace roto ${ref}`);
    }
  }
}
if (problems.length) throw new Error(`La web tiene problemas:\n  ${problems.join("\n  ")}`);
const size = files.reduce((n, f) => n + statSync(f).size, 0);
console.log(`Web lista en ${relative(ROOT, OUT)}/: ${files.length} archivos, ${(size / 1024).toFixed(0)} KB (${SITE_URL})`);
