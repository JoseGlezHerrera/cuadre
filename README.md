# Cuadre

[![CI](https://github.com/JoseGlezHerrera/cuadre/actions/workflows/ci.yml/badge.svg)](https://github.com/JoseGlezHerrera/cuadre/actions/workflows/ci.yml)
[![Pages](https://github.com/JoseGlezHerrera/cuadre/actions/workflows/pages.yml/badge.svg)](https://joseglezherrera.github.io/cuadre/)

App de finanzas personales que lee tus movimientos (**Trade Republic**, **CaixaBank / imagin**, **Revolut**, **N26**, la **Norma 43** de cualquier banco español o el CSV o Excel de **cualquier banco**) y te dice cuánto te ha sobrado cada mes, cuánto ganarías si vendes hoy y cuánto pagarás en la Renta.

Funciona **sin servidor y sin conexión**: los archivos se procesan en el propio dispositivo y los datos no salen de él.

- Web y app en el navegador: <https://joseglezherrera.github.io/cuadre/> (con datos de ejemplo, sin instalar nada)
- Android: pronto en Google Play ([STORE.md](STORE.md))
- Privacidad: [PRIVACY.md](PRIVACY.md), también dentro de la app (Ajustes) y en la web

> App independiente, sin relación con Trade Republic Bank GmbH, CaixaBank, S.A. ni ningún otro banco. Cálculos orientativos; no es asesoramiento financiero ni fiscal.

## Qué hace

- **Varios bancos**: Trade Republic (CSV), CaixaBank o imagin (Excel o CSV), Revolut y N26 (CSV) y la Norma 43 (cuaderno 43 de la AEB) de cualquier banco español se reconocen solos; para cualquier otro banco, la primera vez dices qué columna es qué y el formato se recuerda. En Android, «Compartir → Cuadre» desde la app del banco importa el archivo sin buscarlo en Descargas.
- **Estado de cada cuenta** (Ajustes): hasta qué día está al día y, si el banco da el saldo tras cada movimiento (CaixaBank, Revolut, Norma 43 o un formato con columna de saldo), si falta un tramo entre dos importaciones. Sin saldo no se afirma nada: solo la fecha.
- **Recordatorios para importar** (Android): por cuenta, «Hace 30 días que no importas CaixaBank» cuando pasan los días que elijas (7 a 90) sin importarla, y cada tantos días más mientras no lo hagas. Son notificaciones locales del propio móvil, sin servidor: el permiso se pide al activar el primero y el aviso solo dice el nombre del banco, nunca importes ni saldos.
- **Resumen del mes**: lo que te ha sobrado (o faltado), ingresos frente a gastos, invertido, saldo, los últimos 6 meses y avisos útiles («Restauración: un 77 % más que tu media»).
- **Movimientos**: buscador, filtros, totales por día, categorías automáticas (MCC y palabras clave) que puedes corregir y convertir en reglas, y «deshacer».
- **Cuentas propias**: los traspasos entre tus cuentas no cuentan como gasto ni como ingreso. El IBAN de un extracto de CaixaBank se marca solo como tuyo, y si un lado de un traspaso ya es interno, su otro lado en otra cuenta tuya (mismo importe, ±4 días) también.
- **Cartera**: lotes FIFO, coste con comisiones, ganancia latente y realizada, reparto y rentabilidad anual (XIRR, solo con un año de historia o más).
- **¿Y si vendo?**: lo que entraría en tu cuenta y el beneficio neto, descontando la comisión del bróker y el **IRPF del ahorro** (tramos 19–30 % sobre lo ya realizado en el año, compensación del 25 %). También calcula el precio para no perder y el necesario para ganar X € netos, y avisa de la regla de los 2 meses.
- **Renta (España)**: intereses, dividendos y ganancias o pérdidas por FIFO, con la **cuota estimada**, el tipo marginal y dónde empieza el siguiente tramo.
- **Copias de seguridad** en JSON validadas campo a campo, restauración y borrado total. Si los datos guardados se corrompen, la app lo detecta y no los sobrescribe.

## Estructura

```
app/                  Vue 3 + TypeScript + Vite · Capacitor 8 (Android, target API 36)
  src/core/           lógica pura y probada: categorías, FIFO, XIRR, Renta, simulador, informes, demo
  src/core/import/    importadores: registro, Trade Republic, CaixaBank, mapeo genérico, lector .xls propio
  src/native/         puente con el código nativo («Compartir → Cuadre»)
  native/android/     código nativo propio (plugin ShareIntent); harden_android.py lo copia a android/
  src/storage.ts      guardado local con escritura A/B (un corte a mitad no corrompe nada)
  src/store.ts        estado: mutaciones en serie, deshacer, detección de datos dañados
  src/views/          Resumen, Movimientos, Cartera, Renta, Ajustes
  src/styles/         tokens de diseño (paleta canaria), fuentes empaquetadas (OFL)
  e2e/                Playwright: flujos, accesibilidad (axe), modo adversario, detector de desbordes, web
  scripts/            build-site.ts, store-screenshots.spec.ts, harden_android.py, make_icons.py,
                      make_web_images.py, make_import_fixtures.py, smoke-android.sh
  android/            proyecto nativo (generado por Capacitor y endurecido)
site/                 portada de GitHub Pages (HTML y CSS estáticos, sin JavaScript)
store/                icono, gráfico destacado y capturas de Play; CSV de ejemplo para revisores
.github/              CI, Pages, Release, CodeQL y Dependabot
```

## Desarrollo

Requisitos: Node ≥ 22.18 (ejecuta TypeScript directamente) y, para Android, Android Studio con JDK 21 y el SDK 36.

```bash
cd app
npm ci --ignore-scripts
npm run dev              # http://localhost:5173 (en web, los datos van a IndexedDB)
npm test                 # 304 pruebas unitarias (importadores, .xls, FIFO, Renta, copias, fuzz, rendimiento)
npm run typecheck        # vue-tsc, también las pruebas y los scripts
npm run build:site       # build de la app + web completa en ../site-dist
npx playwright install chromium   # solo la primera vez
npm run test:e2e         # 96 pruebas E2E en móvil (Pixel 7) y escritorio, sobre el build real
npm run store:screenshots && python3 scripts/make_web_images.py   # capturas de Play y de la web
```

## Importar de varios bancos

Todo el núcleo (Resumen, Movimientos, Cartera, Renta, simulador) trabaja con un **modelo canónico** (`src/core/types.ts`): cada movimiento tiene su cuenta, su origen y una operación normalizada (`card`, `transfer_in`, `direct_debit`, `interest`, `withholding`, `buy`, `sell`...), venga del banco que venga. Las copias de la versión anterior (solo Trade Republic) se migran al cargarlas.

Un archivo entra siempre por el mismo sitio (`src/core/import/index.ts`), lo elijas con «Importar» o llegue por «Compartir»:

1. **Qué es, por su contenido** (no por la extensión): Norma 43, Excel (`.xlsx` y `.xls`, con lectores propios y sin dependencias), texto en UTF-8, UTF-16 o Windows-1252 con cualquier separador, o algo que no se puede leer (PDF, `.ods`, una web disfrazada de Excel, OFX, CAMT.053, un Excel con contraseña), con un mensaje que dice qué hacer.
2. **Formatos que ya enseñaste a la app**: se reconocen por su cabecera y se usan tal cual.
3. **Bancos conocidos** (`PRESETS`): Trade Republic, CaixaBank, Revolut (solo lo completado, comisión aparte, una cuenta por producto; lo que no es EUR no se importa y se avisa) y N26 (sus dos formatos de CSV; cada Space es una cuenta, y el IBAN de la otra parte marca solos los traspasos con tus cuentas), que se reconocen solos. La **Norma 43** (`n43.ts`, posiciones del cuaderno 43 de AEB/CECA/UNACC de junio de 2012) lee varias cuentas por fichero, reconstruye el IBAN con sus dígitos de control, deduce la operación del concepto común y comprueba que saldo inicial + movimientos = saldo final (y los totales del registro 33): si no cuadra, importa pero avisa y no da saldos.
4. Si no, **mapeo de columnas** con una propuesta automática y vista previa; se guarda en el dispositivo, en las copias de seguridad, y se puede olvidar en Ajustes.

Los lectores de Excel se cargan solo al abrir un Excel (no pesan en el arranque) y leen únicamente valores: de una fórmula, el resultado guardado; nunca se evalúa nada. El de `.xlsx` (`zip.ts`, `xml.ts`, `xlsx.ts`) usa el `DecompressionStream` del propio navegador; cuenta el tamaño descomprimido mientras descomprime (las bombas ZIP se cortan), comprueba el CRC, rechaza ZIP cifrados y ZIP64 y no admite `<!DOCTYPE>`, así que no hay entidades externas que expandir. No usa SheetJS: el paquete de npm lleva años sin actualizarse y tiene vulnerabilidades conocidas.

Para añadir un banco que exporta una tabla (BBVA, Santander, ING, Revolut, N26...): un `Preset` como `caixabank.ts` (detectar la cabecera → filas canónicas), con un fixture **inventado** y sus pruebas. Para un estándar que no es una tabla (Norma 43, OFX, CAMT.053): un `DocumentImporter` en `DOCUMENTS`. Los extractos sin id por movimiento reciben uno estable a partir de su contenido, así reimportar un periodo que se solapa no duplica nada. Y si el mismo extracto llega en dos formatos (el Excel y la Norma 43 de CaixaBank), se reconoce por cuenta, día e importe, contando repeticiones.

**Android**: el plugin `ShareIntent` (`native/android/ShareIntentPlugin.java`) hace que Cuadre aparezca en «Compartir» y en «Abrir con» para CSV, TSV y Excel (`.xls` y `.xlsx`). Solo acepta `content://` de otra app, como mucho 10 MB, y lo lee en un hilo aparte; no pide permisos de almacenamiento.

## CI/CD (GitHub Actions)

| Workflow | Cuándo | Qué hace |
|---|---|---|
| `ci.yml` | push a `main`, PR | `npm audit`, tipos, pruebas unitarias, build de app y web, E2E en móvil y escritorio · APK de depuración y lint de Android, comprobando que el proyecto nativo sigue endurecido · **arranque en emulador Android 16**: instala el APK, espera a que la web esté lista y falla si hay cierres, ANR o errores de JS/CSP · actionlint y zizmor sobre los propios workflows |
| `pages.yml` | push a `main` | publica portada, política y app web en GitHub Pages |
| `release.yml` | etiqueta `vX.Y.Z` | comprueba que la etiqueta coincide con la versión, genera el **AAB firmado**, verifica la firma y lo deja como artefacto |
| `codeql.yml` | push, PR y semanal | análisis de seguridad de TypeScript y de los workflows |
| `dependabot.yml` | semanal | npm, Gradle y acciones, con 7 días de espera para versiones recién publicadas |

Criterios aplicados en todos: acciones fijadas por SHA, permisos mínimos por trabajo (`permissions: {}` por defecto), `persist-credentials: false`, `npm ci --ignore-scripts`, sin cachés en los workflows que publican y sin expresiones `${{ }}` dentro de `run:`.

## Android

```bash
cd app
npm run android:sync     # build web + copia al proyecto Android
npm run android:open     # Android Studio → Run para probar en tu móvil
```

APK de prueba sin Android Studio: `cd app/android && ./gradlew assembleDebug` → `app/build/outputs/apk/debug/app-debug.apk`. CI también lo deja como artefacto (`cuadre-debug-apk`) en cada push.

### Versión firmada para Google Play

1. Crea la **clave de subida** una sola vez, fuera del repo, y guarda una copia en un sitio seguro:
   ```bash
   keytool -genkeypair -v -keystore ~/claves/cuadre-upload.jks -keyalg RSA -keysize 4096 -validity 10000 -alias cuadre
   ```
   Con **Play App Signing**, Google guarda la clave de firma final. Si pierdes la de subida, se puede sustituir desde Play Console.
2. En GitHub, *Settings → Environments → New environment* `play-release` (añade tu usuario como revisor obligatorio) y crea estos secretos:
   - `ANDROID_KEYSTORE_BASE64`: `base64 -w0 ~/claves/cuadre-upload.jks`
   - `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` (`cuadre`) y `ANDROID_KEY_PASSWORD`

   Usa contraseñas sin `\`: van a un fichero `.properties`.
3. Sube la versión en `app/package.json` (de ella salen `versionName` y `versionCode = x·10000 + y·100 + z`), ejecuta `python3 scripts/harden_android.py` y crea la etiqueta:
   ```bash
   git tag v1.1.0 && git push origin v1.1.0
   ```
   El workflow *Release* deja `app-release.aab` y su SHA-256 en los artefactos de la ejecución.

En local también funciona: crea `app/android/keystore.properties` (está en `.gitignore`) con `storeFile`, `storePassword`, `keyAlias` y `keyPassword`, y ejecuta `./gradlew bundleRelease`. Sin ese fichero, `bundleRelease` genera un AAB **sin firmar**; el workflow de release lo detecta y falla.

Si regeneras `android/` (`npx cap add android`), vuelve a aplicar `python3 scripts/harden_android.py && python3 scripts/make_icons.py`.

## Seguridad y privacidad

- **Sin red**: no hay servidor, analítica ni SDK de terceros. CSP con `connect-src 'self'`, `object-src 'none'`, `base-uri 'none'`, `form-action 'none'` y `frame-src 'none'`. En la web publicada, además, `script-src 'self'` sin excepciones; en Android se mantiene `'unsafe-inline'` porque Capacitor puede inyectar su puente como script en línea. Las pruebas E2E fallan si la app hace cualquier petición externa.
- **Recordatorios sin alarmas exactas**: se quitan del manifiesto `SCHEDULE_EXACT_ALARM` y `WAKE_LOCK`, que declara el plugin de notificaciones y no hacen falta; quedan `POST_NOTIFICATIONS` (pedido en contexto) y `RECEIVE_BOOT_COMPLETED` (el plugin reprograma los avisos al reiniciar el móvil; además, la app los recalcula cada vez que se abre). Canal y aviso con visibilidad privada en la pantalla de bloqueo.
- **Almacenamiento privado** (`Directory.Data`) con escritura A/B y número de secuencia. Si una copia interna está dañada se carga la anterior y se avisa; si no se puede leer ninguna, la app bloquea las escrituras y ofrece restaurar o empezar de cero (nunca sobrescribe en silencio).
- **Sin copias automáticas**: `allowBackup=false` y `dataExtractionRules` excluyen todo de la nube y de la transferencia entre móviles.
- **Entrada no fiable**: CSV, Excel, archivos compartidos y copias validados campo a campo, con límites de tamaño y sin caracteres de control ni bidi. El lector de Excel comprueba cada desplazamiento, detecta cadenas de sectores en bucle y acota la memoria; se prueba con 400 archivos corrompidos al azar. Los importes con separadores incoherentes se rechazan con su motivo en vez de leerse mal. Probado contra XSS, contaminación de prototipos, archivos hostiles, valores extremos, fallos de almacenamiento y carreras.
- **Sin `v-html`**: la política de privacidad se pinta con un parser propio que solo admite enlaces `https:` y `mailto:`.
- **Clickjacking**: la app se niega a pintarse dentro de un iframe (GitHub Pages no permite enviar `X-Frame-Options`).
- WebView sin depuración remota en release, `usesCleartextTraffic=false` y `FileProvider` limitado a la caché (la copia exportada se borra a los 60 s).
- `npm audit`: 0 vulnerabilidades (también en desarrollo). Ver [SECURITY.md](SECURITY.md) para informar de un fallo.

## Decisiones técnicas

- **`overrides.tar: ^8.1.0`**: `@capacitor/cli` 8.6.3 (y también la 9.0.0) trae `tar@7`, con 20 avisos de seguridad sobre extracción de enlaces simbólicos. La CLI solo lo usa para descomprimir sus propias plantillas; se ha comprobado con tar 8 que `cap sync` y la extracción de la plantilla Android funcionan. Quítalo cuando Capacitor actualice la dependencia.
- **`overrides.playwright-core: 1.63.0`**: evita una segunda copia de Playwright que arrastra `@axe-core/playwright`.
- **Capacitor 8**: Capacitor 9 ya está publicado (AGP 9, R8 por defecto en release, cambios en SystemBars). La migración (`npx cap migrate`) necesita compilar y probar en un dispositivo; Capacitor 8 sigue soportado.
- **R8 (minify) desactivado** en release: la app es casi toda web y así se evita romper código nativo por reglas de ofuscación sin probar. Se puede revisar junto con la migración a Capacitor 9, que lo activa por defecto.

## Limitaciones conocidas

- Los exports no traen cotizaciones: el precio actual se introduce a mano.
- Algunos tipos de movimiento no aparecían en los archivos de prueba. Si al importar ves «movimientos que la app aún no sabe interpretar», se cuentan como gasto o ingreso según su signo; para reconocerlos hay que añadirlos en `src/core/import/tr.ts` (códigos de Trade Republic) o `src/core/import/infer.ts` (conceptos de extractos bancarios).
- Aún no se leen OFX, CAMT.053 ni `.ods`: se reconocen y se explica cómo exportar en otro formato. Para `.xlsx` hace falta un navegador del sistema (Android System WebView) de 2022 o posterior; si es más antiguo, la app lo dice.
- La versión web no aparece en «Compartir» (haría falta un service worker); en la web se usa «Importar».
- La regla de los 2 meses es una aproximación: mismo ISIN y compras en los 2 meses anteriores o posteriores, sin contar los lotes vendidos.
- IRPF para residentes en territorio común. No incluye pérdidas de años anteriores, la deducción por doble imposición de dividendos extranjeros ni la horquilla de precios del mercado.
- **Versión web**: los datos se guardan en el navegador, en el origen `joseglezherrera.github.io`, que comparten todas las webs de Pages de esa cuenta. Para datos reales, usa la app Android o publica la web con un dominio propio.
