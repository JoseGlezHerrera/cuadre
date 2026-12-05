<p align="center">
  <a href="https://joseglezherrera.github.io/cuadre/">
    <img src="site/img/og.png" width="100%" alt="Cuadre: ¿te cuadran las cuentas? Un extracto de mayo de 2026 que termina en «Te ha sobrado +272,41 €» con doble raya." />
  </a>
</p>

<p align="center">
  <a href="https://joseglezherrera.github.io/cuadre/"><b>Web</b></a>
  &nbsp;·&nbsp;
  <a href="https://joseglezherrera.github.io/cuadre/app/"><b>Probar en el navegador</b></a>
  &nbsp;·&nbsp;
  <a href="PRIVACY.md">Privacidad</a>
  &nbsp;·&nbsp;
  <a href="SECURITY.md">Seguridad</a>
</p>

<p align="center">
  <a href="https://github.com/JoseGlezHerrera/cuadre/actions/workflows/ci.yml"><img src="https://github.com/JoseGlezHerrera/cuadre/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/JoseGlezHerrera/cuadre/actions/workflows/codeql.yml"><img src="https://github.com/JoseGlezHerrera/cuadre/actions/workflows/codeql.yml/badge.svg" alt="CodeQL" /></a>
  <a href="https://joseglezherrera.github.io/cuadre/"><img src="https://github.com/JoseGlezHerrera/cuadre/actions/workflows/pages.yml/badge.svg" alt="Pages" /></a>
</p>

**Cuadre** es una app de finanzas personales que lee lo que ya descargas de tu banco y te dice cuánto te ha sobrado este mes, cuánto te quedaría si vendes hoy y cuánto pagarás en la Renta.

**No tiene servidor.** Los archivos se leen en tu móvil (o en tu navegador) y tus movimientos no salen de ahí: sin cuentas, sin analítica, sin SDK de terceros. Lo único opcional (y apagado de serie) son los precios de bolsa en Android, que se piden con los códigos de tus valores y nunca con importes. App Android (pronto en Google Play) y la misma app en la web, con datos de ejemplo para probarla sin instalar nada.

<p align="center">
  <picture><source media="(prefers-color-scheme: dark)" srcset="site/img/resumen-oscuro.webp" /><img src="site/img/resumen-claro.webp" width="23%" alt="Resumen del mes: te ha sobrado 272,41 euros." /></picture>
  <picture><source media="(prefers-color-scheme: dark)" srcset="site/img/movimientos-oscuro.webp" /><img src="site/img/movimientos-claro.webp" width="23%" alt="Movimientos agrupados por día, con buscador y filtros." /></picture>
  <picture><source media="(prefers-color-scheme: dark)" srcset="site/img/si-vendo-oscuro.webp" /><img src="site/img/si-vendo-claro.webp" width="23%" alt="¿Y si vendo?: entrarían 958,79 euros, 47,62 de beneficio después de impuestos." /></picture>
  <picture><source media="(prefers-color-scheme: dark)" srcset="site/img/renta-oscuro.webp" /><img src="site/img/renta-claro.webp" width="23%" alt="Renta: 9,62 euros a pagar por el ahorro." /></picture>
</p>

> App independiente, sin relación con Trade Republic Bank GmbH, CaixaBank, S.A., Revolut, N26 ni ningún otro banco. Cálculos orientativos: no es asesoramiento financiero ni fiscal.

## Lo que te contesta

| | |
|---|---|
| **¿Cuánto me ha sobrado este mes?** | Ingresos frente a gastos, con lo invertido aparte y sin contar como gasto los traspasos entre tus cuentas. Los últimos 6 meses, avisos de lo que se sale de tu media («Restauración: un 77 % más que tu media») y los cargos que se repiten cada mes. |
| **¿En qué se me va el dinero?** | Categorías automáticas (código MCC del comercio y palabras clave) que puedes corregir y convertir en reglas. Buscador, filtros, totales por día y «deshacer». |
| **¿Y si vendo hoy?** | Lo que entraría en tu cuenta y el beneficio neto, con la comisión del bróker, el coste por **FIFO** y el **IRPF del ahorro** (tramos del 19 al 30 % sobre lo ya realizado en el año). El precio para no perder, el necesario para ganar X € netos y aviso de la regla de los 2 meses. |
| **¿Cuánto pagaré en la Renta?** | Intereses, dividendos y ganancias o pérdidas por FIFO, con la **cuota estimada**, el tipo marginal y dónde empieza el siguiente tramo. |
| **¿Cómo va mi cartera?** | Lotes FIFO, coste con comisiones, ganancia latente y realizada, reparto y rentabilidad anual (XIRR, con un año de historia o más). En Android, **precios automáticos** opcionales: valor, ganancia y variación del día al momento, sin teclear ningún precio (ver «Cotizaciones en línea»). |
| **¿Y mi plan de inversión?** | «50 € al mes en tu ETF, el día 2»: lo configuras una vez y Cuadre apunta cada compra solo, aunque no abras la app ese día, como **estimada** y con el precio de ese día. Al importar el CSV del bróker la real la sustituye (nunca las dos) y lo que no casa te lo enseña para que decidas. Pausar, editar o borrar un plan no toca lo ya apuntado. |
| **¿Y ese valor que no tengo?** | En Android, con las cotizaciones en línea: busca acciones, ETF e índices, mira su precio, la variación del día y su gráfica, y síguelos en una lista. Desde su ficha apuntas una compra o creas un plan, que cuadran con el CSV del bróker como las demás estimadas. |
| **¿Me falta algún extracto?** | Cada cuenta dice hasta qué día está al día y, si el banco da el saldo, si falta un tramo entre dos importaciones. En Android, **recordatorios** locales por cuenta («Hace 30 días que no importas CaixaBank») que nunca muestran importes ni saldos en la pantalla de bloqueo. |

Y además: copias de seguridad en JSON validadas campo a campo, restauración y borrado total. Si los datos guardados se corrompen, la app lo detecta y no los sobrescribe.

## Bancos y formatos

Exportas los movimientos como siempre y Cuadre reconoce el formato **por su contenido**, no por la extensión. Sin conectar tu cuenta ni dar contraseñas.

| Banco | Qué descargas | Qué hace Cuadre |
|---|---|---|
| **Trade Republic** | CSV de transacciones | Compras, ventas, dividendos e intereses con sus impuestos, y cada pago con tarjeta |
| **CaixaBank e imagin** | Excel (`.xls`) o CSV de movimientos | Reconoce el IBAN del extracto y marca solos los traspasos entre tus cuentas |
| **Revolut** | Extracto en CSV | Solo lo completado, comisión aparte, una cuenta por producto; lo que no es EUR se avisa |
| **N26** | CSV de la web (formato nuevo y antiguo) | Cada Space como una cuenta; el IBAN de la otra parte detecta tus traspasos |
| **Cualquier banco español** | Norma 43 (cuaderno 43 de la AEB) | Varias cuentas por archivo; comprueba saldo inicial + movimientos = saldo final |
| **Cualquier otro** | CSV o Excel (`.xlsx`, `.xls`) | La primera vez dices qué columna es qué; el formato se recuerda |

- **En Android**, «Compartir → Cuadre» desde la app del banco importa el archivo sin buscarlo en Descargas.
- **Sin duplicados**: reimportar un periodo que se solapa no duplica nada, y si el mismo extracto llega en dos formatos (el Excel y la Norma 43 de CaixaBank) se reconoce por cuenta, día e importe.
- OFX, CAMT.053, `.ods`, PDF y Excel con contraseña se reconocen y la app explica qué exportar en su lugar.

## Cotizaciones en línea (opcionales)

Apagadas de serie y solo en la app de Android. Al activarlas, una pantalla explica qué se envía y a quién; sin aceptarla no se encienden (tampoco desde una copia de seguridad).

- **Proveedor: [EODHD](https://eodhd.com/)**, con la clave de cada usuario (la gratuita da 20 peticiones al día). Precios de acciones y ETF de EE. UU. y Europa con 15-20 min de retraso, y valor liquidativo diario de los fondos. El cambio de divisas, del **Banco Central Europeo** (sin clave). Detrás de una interfaz (`QuoteProvider`, `src/core/market/types.ts`) para poder cambiar de proveedor sin tocar el resto.
- **ISIN → cotización**: Cuadre busca el ISIN y elige un mercado en euros si existe (Xetra para valores europeos, Fráncfort para el resto, que abre hasta las 22:00), lo guarda y deja elegir otro, escribir el símbolo a mano o dejar un valor «sin precio automático». Sin cotización se usa el precio que pusiste a mano o el de tu última operación, avisando: nunca un precio inventado.
- **Cuándo**: al abrir la app, al volver a ella y cada 15 min con ella delante (con el plan gratis, como mucho una vez por hora). Nunca en segundo plano. Fuera de horario, el último cierre con «mercado cerrado»; siempre a la vista de cuándo es cada precio y si está desactualizado. Ante 402, 429, sin conexión o tiempo agotado, espera escalonada y los últimos precios guardados.
- **Qué sale del móvil**: ISIN, símbolos, monedas y lo que escribes en el buscador. Nunca importes, acciones, saldos ni movimientos: una prueba E2E compara las peticiones reales con la lista exacta permitida y otra comprueba que, apagadas, no hay ninguna.
- **La clave nunca toca la parte web**: se pega en un cuadro nativo de Android, se cifra con AES-GCM y una llave del Android Keystore y solo la usa el plugin `MarketDataPlugin`, que construye las URL desde una lista cerrada (`MarketRequests.java`, con pruebas JUnit): solo `eodhd.com` y `data-api.ecb.europa.eu`, solo HTTPS, sin seguir redirecciones, con tiempo y tamaño acotados. EODHD solo admite la clave como parámetro de la URL: esa URL existe únicamente dentro del plugin (no se registra, no vuelve a la interfaz y, sin redirecciones, no puede acabar en otro sitio), y al BCE nunca se le manda. La parte web sigue con `connect-src 'self'`.
- **Todo lo que llega se valida** con un esquema (números finitos y en rango, fechas reales, códigos con formato, textos limpios y acotados) y se pinta como texto: ni `innerHTML` ni `v-html`. Dinero con decimales exactos.

## Planes de inversión

- **Calendario**: el día elegido o, en meses más cortos, el último; si cae en fin de semana o festivo (los de TARGET2 más el 24 y el 31 de diciembre), el siguiente día hábil, como el bróker. Todo con fechas de calendario: el cambio de hora no adelanta ni pierde ninguna compra.
- **Recuperación sin duplicados**: al abrir la app, al volver a ella y tras cada cambio se apunta lo que tocaba desde la última vez. Cada compra tiene un identificador fijo (`plan:<id>:<fecha programada>`), así que repetir el cálculo, procesar dos veces a la vez o importar dos veces no duplica nada.
- **Precio de ese día**: con las cotizaciones en línea, el cierre de ese día (o el anterior más cercano si su bolsa no abrió) y, si no cotiza en euros, el cambio del BCE de ese día. Para no revelar las fechas de tus compras se pide una ventana que acaba hoy (40 días, o un año si hace falta) y la serie del BCE como «últimas N observaciones». Sin precio de ese día la compra espera y puedes ponerlo tú; nunca se inventa.
- **Cuadre con el CSV**: una compra real del mismo valor e importe a ±5 días sustituye a la estimada. Si el archivo cubría su fecha y no hay ninguna, te la enseña: mantenerla, quitarla (no se volverá a apuntar) o decir cuál es la real. Si importas antes de que la app la apunte, no se estima nada.
- **Pausar, editar y borrar**: un plan guarda tramos con su importe y su día. Pausar cierra el tramo, reanudar abre otro desde hoy y editar cuenta desde hoy; borrar deja de apuntar y conserva lo apuntado. Las compras estimadas van con tus datos y en la copia de seguridad.

## Buscador de mercado

En Cartera, con las cotizaciones en línea encendidas.

- **Buscar** por nombre, símbolo o ISIN. Se busca al dejar de escribir (450 ms), no con cada tecla, y antes de enviar se quita todo lo que no sea letras, números, espacios y `. & ' -`, lo mismo que acepta el plugin. Una búsqueda repetida en la misma semana sale de la caché sin gastar peticiones, aunque cambien mayúsculas o acentos. Un valor sale una vez aunque cotice en veinte bolsas, con el mercado en euros si lo hay; con el plan gratuito, la hoja dice cuántas peticiones quedan hoy.
- **Ficha**: precio, variación del día, equivalencia en euros al cambio del BCE y gráfica de 1S, 1M, 1A y Máx. con una sola petición de cierres diarios por valor y día (una ventana fija que acaba hoy: 30 años, o el último año con el plan gratuito, que no da más). 1D usa datos intradía (5 peticiones, de las últimas 36 horas), que solo dan algunos planes de pago; con el gratuito ni se piden y la ficha lo explica. La gráfica se recorre con el teclado, anuncia el precio a los lectores de pantalla y tiene su tabla de datos.
- **Seguir**: hasta 50 valores en una lista con precio y variación del día, refrescados con la misma pauta y el mismo presupuesto de peticiones que la cartera.
- **Apuntar una compra** o **crear un plan** desde la ficha, aunque aún no tengas ese valor. La compra apuntada entra en la cartera como estimada, con el precio que pongas (de serie, el actual en euros), y al importar el CSV del bróker la real la sustituye, como con los planes; si el archivo cubría su fecha y no aparece, el informe de importación lo dice. Se quita desde Movimientos.
- **Todo lo del proveedor es texto**: nombres, bolsas y monedas pasan por el mismo esquema que las cotizaciones y se pintan como texto (una prueba E2E busca un nombre con HTML y comprueba que no se ejecuta).

## Cómo está hecho

Vue 3 + TypeScript + Vite, empaquetada para Android con Capacitor 8 (API 36). Importes con `big.js` (decimales exactos). Sin backend: todo el núcleo es TypeScript puro y probado.

Todo archivo entra por el mismo sitio (`src/core/import/index.ts`), lo elijas con «Importar» o llegue por «Compartir», y acaba en un **modelo canónico** con el que trabajan todas las pantallas:

```mermaid
flowchart LR
  F["Archivo del banco"] --> Q{"¿Qué es?<br/>(por su contenido)"}
  Q -->|Norma 43| N43["n43.ts"]
  Q -->|Excel| XL["xls.ts · xlsx.ts<br/>lectores propios"]
  Q -->|Texto| CSV["csv.ts<br/>UTF-8, UTF-16, Windows-1252"]
  XL --> T["Tabla"]
  CSV --> T
  T --> P{"¿Formato conocido?"}
  P -->|Perfil guardado| M["Mapeo recordado"]
  P -->|Banco conocido| K["Presets<br/>TR · CaixaBank · Revolut · N26"]
  P -->|Desconocido| G["Mapeo de columnas<br/>con vista previa"]
  N43 --> C[("Modelo canónico")]
  M --> C
  K --> C
  G --> C
  C --> D["Sin duplicados<br/>id estable + cuenta, día e importe"]
  D --> V["Resumen · Movimientos · Cartera · Renta · Tus cuentas"]
```

- **Modelo canónico** (`src/core/types.ts`): cada movimiento tiene cuenta, origen y una operación normalizada (`card`, `transfer_in`, `direct_debit`, `interest`, `withholding`, `buy`, `sell`...), venga del banco que venga. Las copias de la versión anterior (solo Trade Republic) se migran al cargarlas.
- **Norma 43** (`n43.ts`): posiciones del cuaderno 43 de AEB/CECA/UNACC (junio de 2012). Reconstruye el IBAN con sus dígitos de control, deduce la operación del concepto común y comprueba los totales del registro 33; si no cuadra, importa pero avisa y no da saldos.
- **Excel sin dependencias**: el lector de `.xls` (CFB/BIFF) y el de `.xlsx` (`zip.ts`, `xml.ts`, `xlsx.ts`) son propios y se cargan solo al abrir un Excel. Leen valores, nunca evalúan fórmulas. El de `.xlsx` usa el `DecompressionStream` del navegador, corta las bombas ZIP mientras descomprime, comprueba el CRC, rechaza ZIP cifrados y ZIP64 y no admite `<!DOCTYPE>`. No usa SheetJS: el paquete de npm lleva años sin actualizarse y tiene vulnerabilidades conocidas.
- **Añadir un banco** que exporta una tabla (BBVA, Santander, ING...): un `Preset` como `caixabank.ts` (detectar la cabecera → filas canónicas), con un fixture **inventado** y sus pruebas. Un estándar que no es una tabla (OFX, CAMT.053) sería un `DocumentImporter` en `DOCUMENTS`.

<details>
<summary><b>Estructura del repositorio</b></summary>

```
app/                  Vue 3 + TypeScript + Vite · Capacitor 8 (Android, target API 36)
  src/core/           lógica pura y probada: categorías, FIFO, XIRR, Renta, simulador, informes,
                      estado de las cuentas, recordatorios, datos de ejemplo
  src/core/import/    importadores: registro, Trade Republic, CaixaBank, Revolut, N26, Norma 43,
                      mapeo genérico; lectores de CSV, .xls y .xlsx (ZIP y XML propios)
  src/core/market/    cotizaciones: proveedor EODHD, cambio del BCE, horarios de bolsa, valoración,
                      cuándo refrescar, caché, ajustes y buscador (todo validado y probado sin red)
  src/core/plans/     planes de inversión: calendario (festivos, días 29-31), ejecuciones, estimadas, compras
                      apuntadas a mano y cuadre con el CSV
  src/market.ts       servicio de cotizaciones: refresco, cuota, esperas tras errores, precios efectivos,
                      búsqueda, gráficas y lista de seguimiento
  src/plans.ts        planes en marcha: apunta lo que toca con el precio de su día
  src/native/         puente con Android: «Compartir → Cuadre», recordatorios y cotizaciones
  native/android/     código nativo propio (plugins ShareIntent y MarketData, almacén de la clave y sus
                      pruebas JUnit); harden_android.py lo copia a android/
  src/storage.ts      guardado local con escritura A/B (un corte a mitad no corrompe nada)
  src/store.ts        estado: mutaciones en serie, deshacer, detección de datos dañados
  src/views/          Resumen, Movimientos, Cartera, Renta, Ajustes
  src/styles/         tokens de diseño (paleta canaria), fuentes empaquetadas (OFL)
  e2e/                Playwright: flujos, accesibilidad (axe), modo adversario, detector de desbordes, web
  scripts/            build-site.ts, store-screenshots.spec.ts, og.html, harden_android.py,
                      make_icons.py, make_web_images.py, make_import_fixtures.py, smoke-android.sh
  android/            proyecto nativo (generado por Capacitor y endurecido)
site/                 portada de GitHub Pages (HTML y CSS estáticos, sin JavaScript)
store/                icono, gráfico destacado y capturas de Play; CSV de ejemplo para revisores
.github/              CI, Pages, Release, CodeQL y Dependabot
```

</details>

## Privacidad y seguridad

- **Sin red salvo lo opcional**: no hay servidor, analítica ni SDK de terceros. CSP con `connect-src 'self'`, `object-src 'none'`, `base-uri 'none'`, `form-action 'none'` y `frame-src 'none'`. En la web publicada, además, `script-src 'self'` sin excepciones; en Android se mantiene `'unsafe-inline'` porque Capacitor puede inyectar su puente como script en línea. Las pruebas E2E fallan si la app o la web hacen cualquier petición externa. Las cotizaciones en línea (opcionales) las pide solo el plugin nativo, a dos hosts fijos por HTTPS (ver «Cotizaciones en línea»).
- **Red de Android endurecida**: `network_security_config.xml` sin tráfico en claro y solo con las autoridades de certificación del sistema (nada de CA instaladas por el usuario).
- **La portada no tiene ni una línea de JavaScript**: su CSP no permite scripts ni conexiones, y una prueba lo comprueba.
- **Almacenamiento privado** (`Directory.Data`) con escritura A/B y número de secuencia. Si una copia interna está dañada se carga la anterior y se avisa; si no se puede leer ninguna, la app bloquea las escrituras y ofrece restaurar o empezar de cero (nunca sobrescribe en silencio).
- **Sin copias automáticas**: `allowBackup=false` y `dataExtractionRules` excluyen todo de la nube y de la transferencia entre móviles.
- **Recordatorios sin alarmas exactas**: se quitan del manifiesto `SCHEDULE_EXACT_ALARM` y `WAKE_LOCK`, que declara el plugin de notificaciones y no hacen falta; quedan `POST_NOTIFICATIONS` (pedido en contexto, al activar un aviso) y `RECEIVE_BOOT_COMPLETED` (el plugin reprograma los avisos al reiniciar el móvil; además, la app los recalcula cada vez que se abre). Canal y aviso con visibilidad privada en la pantalla de bloqueo.
- **Entrada no fiable**: CSV, Excel, archivos compartidos y copias validados campo a campo, con límites de tamaño y sin caracteres de control ni bidi. Los lectores de Excel comprueban cada desplazamiento, detectan cadenas de sectores en bucle y acotan la memoria; se prueban con cientos de archivos corrompidos al azar. Los importes con separadores incoherentes se rechazan con su motivo en vez de leerse mal. Probado contra XSS, contaminación de prototipos, archivos hostiles, valores extremos, fallos de almacenamiento y carreras.
- **Sin `v-html`**: la política de privacidad se pinta con un parser propio que solo admite enlaces `https:` y `mailto:`.
- **Clickjacking**: la app se niega a pintarse dentro de un iframe (GitHub Pages no permite enviar `X-Frame-Options`).
- WebView sin depuración remota en release, `usesCleartextTraffic=false` y `FileProvider` limitado a la caché (la copia exportada se borra a los 60 s). El plugin «Compartir» solo acepta `content://` de otra app, como mucho 10 MB, y no pide permisos de almacenamiento.
- `npm audit --omit=dev`: 0 vulnerabilidades. Entre las herramientas de desarrollo hay una baja en `minimatch` (la trae `@capacitor/cli` a través de `rimraf` y `glob`), que no va dentro de la app y se arregla con `npm audit fix`. Para informar de un fallo: [SECURITY.md](SECURITY.md).

## Desarrollo

Requisitos: Node ≥ 22.18 (ejecuta TypeScript directamente) y, para Android, Android Studio con JDK 21 y el SDK 36.

```bash
cd app
npm ci --ignore-scripts
npm run dev              # http://localhost:5173 (en web, los datos van a IndexedDB)
npm test                 # 419 pruebas unitarias (importadores, Excel, FIFO, Renta, copias, cotizaciones, planes, buscador, fuzz, rendimiento)
npm run typecheck        # vue-tsc, también las pruebas y los scripts
npm run build:site       # build de la app + web completa en ../site-dist
npx playwright install chromium   # la primera vez y cada vez que suba Playwright
npm run test:e2e         # 148 pruebas E2E en móvil (Pixel 7) y escritorio, sobre el build real
```

Capturas e imágenes, siempre con los datos de ejemplo:

```bash
npm run store:screenshots && python3 scripts/make_web_images.py      # Play y web
npx playwright test -c playwright.store.config.ts -g 1200x630        # solo la imagen para compartir enlaces
```

## CI/CD (GitHub Actions)

| Workflow | Cuándo | Qué hace |
|---|---|---|
| `ci.yml` | push a `main`, PR | `npm audit`, tipos, pruebas unitarias, build de app y web, E2E en móvil y escritorio · APK de depuración, lint y pruebas JUnit de Android, comprobando que el proyecto nativo sigue endurecido · **arranque en emulador Android 16**: instala el APK, espera a que la web esté lista y falla si hay cierres, ANR o errores de JS/CSP · actionlint y zizmor sobre los propios workflows |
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

Si regeneras `android/` (`npx cap add android`), vuelve a aplicar `python3 scripts/harden_android.py && python3 scripts/make_icons.py`.

<details>
<summary><b>Versión firmada para Google Play</b></summary>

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

Lo que falta para publicar está en [STORE.md](STORE.md).

</details>

## Decisiones técnicas

- **Sin servidor, a propósito.** Conectar con el banco (PSD2) exigiría un backend y un contrato con un agregador, y los datos dejarían de estar solo en tu móvil. Importar el archivo que ya te da el banco cubre lo mismo sin ese coste.
- **Lectores de Excel propios** en vez de SheetJS (ver arriba): sin dependencias, solo valores y cargados bajo demanda.
- **Web estática sin JavaScript**: la portada es HTML y CSS; la app web vive aparte, en `/app/`, con su propia CSP.
- **`overrides.tar: ^8.1.0`**: `@capacitor/cli` 8.6.3 (y también la 9.0.0) trae `tar@7`, con 20 avisos de seguridad sobre extracción de enlaces simbólicos. La CLI solo lo usa para descomprimir sus propias plantillas; se ha comprobado con tar 8 que `cap sync` y la extracción de la plantilla Android funcionan. Quítalo cuando Capacitor actualice la dependencia.
- **`@playwright/test` con versión exacta y `overrides.playwright-core: "$@playwright/test"`**: `@axe-core/playwright` pide `playwright-core` por su cuenta y npm podía instalar una segunda copia. El override la ata a la versión del runner, así que cuando Dependabot sube `@playwright/test`, el núcleo sube con él (con la versión escrita a mano, el núcleo se quedaba atrás y las pruebas E2E se caían).
- **Capacitor 8**: Capacitor 9 ya está publicado (AGP 9, R8 por defecto en release, cambios en SystemBars). La migración (`npx cap migrate`) necesita compilar y probar en un dispositivo; Capacitor 8 sigue soportado.
- **R8 (minify) desactivado** en release: la app es casi toda web y así se evita romper código nativo por reglas de ofuscación sin probar. Se puede revisar junto con la migración a Capacitor 9, que lo activa por defecto.

## Limitaciones conocidas

- Los exports no traen cotizaciones: sin las cotizaciones en línea (solo en Android), el precio actual se introduce a mano.
- Lo que da el buscador depende del plan de EODHD de cada usuario: con el gratuito, 20 peticiones al día, un año de histórico en las gráficas y sin gráfica del día.
- Algunos tipos de movimiento no aparecían en los archivos de prueba. Si al importar ves «movimientos que la app aún no sabe interpretar», se cuentan como gasto o ingreso según su signo; para reconocerlos hay que añadirlos en `src/core/import/tr.ts` (códigos de Trade Republic) o `src/core/import/infer.ts` (conceptos de extractos bancarios).
- Aún no se leen OFX, CAMT.053 ni `.ods`. Para `.xlsx` hace falta un navegador del sistema (Android System WebView) de 2022 o posterior; si es más antiguo, la app lo dice.
- La versión web no aparece en «Compartir» (haría falta un service worker) ni tiene recordatorios: en la web se usa «Importar».
- La regla de los 2 meses es una aproximación: mismo ISIN y compras en los 2 meses anteriores o posteriores, sin contar los lotes vendidos.
- IRPF para residentes en territorio común. No incluye pérdidas de años anteriores, la deducción por doble imposición de dividendos extranjeros ni la horquilla de precios del mercado.
- **Versión web**: los datos se guardan en el navegador, en el origen `joseglezherrera.github.io`, que comparten todas las webs de Pages de esa cuenta. Para datos reales, usa la app Android o publica la web con un dominio propio.

---

<p align="center">Hecha en Canarias por <b>José Carlos González Herrera</b> · <a href="mailto:jose.gonzalezh@protonmail.com">jose.gonzalezh@protonmail.com</a></p>
