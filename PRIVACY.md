# Política de privacidad de Cuadre

_Última actualización: 5 de diciembre de 2026_

Cuadre es una app de finanzas personales desarrollada por José Carlos González Herrera (contacto: jose.gonzalezh@protonmail.com). Esta política explica qué ocurre con tus datos al usar la app para Android y su versión web.

## Resumen

**Cuadre no recoge ni comparte tus datos: no hay servidor, cuentas de usuario, publicidad, analítica ni SDK de terceros.** Todo se procesa y se guarda solo en tu dispositivo.

La única excepción es opcional y viene apagada: las **cotizaciones en línea** de la app para Android. Si las activas, la app pide los precios de tus valores a EODHD y el cambio de divisas al Banco Central Europeo, y para eso envía los códigos de esos valores (ISIN y símbolos de bolsa) y, si usas el buscador de mercado, lo que escribes en él. Nunca envía importes, número de acciones, saldos, movimientos ni nada de tus cuentas, y el desarrollador no recibe nada. Los detalles están en «Cotizaciones en línea».

## Qué datos maneja la app

Cuando importas un archivo de movimientos (por ejemplo, el export de transacciones de tu bróker), la app lee esos movimientos: fechas, importes, comisiones e impuestos, nombres de comercios, nombre e IBAN de las contrapartes de transferencias, y los valores en los que inviertes. También guarda lo que introduces tú: categorías, reglas, cuentas propias, precios y la comisión por venta.

Si activas las cotizaciones en línea, guarda además la clave de EODHD que pegues (cifrada) y los últimos precios y tipos de cambio descargados. Si creas planes de inversión, guarda su configuración y las compras que apunta como estimadas. Si usas el buscador de mercado, guarda los valores que sigues, las compras que apuntas a mano y, para no repetir peticiones, tus últimas búsquedas con sus resultados (como mucho 40, de la última semana).

Se usan únicamente para mostrarte tus resúmenes, tu cartera y las estimaciones fiscales dentro de la app.

## Dónde se guardan

- En Android, en el almacenamiento privado de la app, al que otras apps no pueden acceder. No se incluyen en la copia de seguridad automática de Google ni en la transferencia a otro móvil.
- En la versión web, en el almacenamiento local de tu navegador (IndexedDB), solo en tu equipo.
- La parte de la app que maneja tus datos no puede conectarse a ningún sitio: su política de seguridad bloquea cualquier conexión externa. Las cotizaciones en línea, si las activas, las pide un componente nativo de Android que solo puede conectarse a dos direcciones fijas, siempre cifradas (HTTPS).

## Cotizaciones en línea (opcionales, solo en Android)

Vienen apagadas. Antes de activarlas, la app te enseña qué se envía y a quién, y solo se activan si lo aceptas.

- **Qué se envía**: el ISIN de cada valor que tienes en cartera o en un plan de inversión (para encontrar dónde cotiza), los símbolos de bolsa de esos valores (por ejemplo, NVD.F) para pedir su precio, las monedas en las que cotizan (por ejemplo, USD) para pedir el cambio y tu clave de EODHD, solo a EODHD. Para el precio de las compras de tus planes se piden los cierres de una ventana de fechas que acaba hoy (las últimas semanas o el último año), nunca las fechas de tus compras. Si usas el buscador de mercado: lo que escribes en él, cuando paras de escribir y solo con letras, números, espacios y los signos . & ' - (lo demás se quita antes de enviarlo), y los símbolos de los valores que abres o sigues, para su precio y su gráfica (cierres desde hace años hasta hoy o, la del día, las últimas 36 horas). Como en cualquier conexión a internet, los destinatarios ven la dirección IP de tu red.
- **Qué no se envía nunca**: importes, número de acciones, precios de compra, saldos, movimientos, IBAN, nombres, los importes o días de tus planes, las compras que apuntas a mano ni ningún otro dato de tus cuentas.
- **A quién**: a EODHD (EOD Historical Data, de Unicorn Data Services, Lyon, Francia), con la clave de tu propia cuenta. Con ella puede saber qué valores consultas, sigues o buscas, y por tanto cuáles tienes o te interesan, pero no cuántos ni por cuánto. Lo que haga con esas consultas se rige por su política: https://eodhd.com/financial-apis/privacy-policy. Y al Banco Central Europeo (data-api.ecb.europa.eu), sin clave y solo con los códigos de moneda: https://data.ecb.europa.eu/privacy-statement-ecb-data-portal.
- **Cuándo**: al abrir la app, al volver a ella y, con un plan de pago de EODHD, cada 15 minutos mientras la tienes delante. Nunca en segundo plano.
- **Tu clave**: la escribes en un cuadro del propio Android y se guarda cifrada con el almacén de claves del móvil (Android Keystore). No pasa por la parte web de la app, no se incluye en las copias de seguridad y solo se envía a EODHD.
- **Cómo apagarlas**: en Ajustes, Cotizaciones en línea. Apagadas, la app no se conecta a nada. «Borrar todos los datos» borra también la clave y los precios descargados.

La app se conecta directamente con EODHD y con el Banco Central Europeo: nada de esto pasa por un servidor del desarrollador.

## Copias de seguridad

Si eliges «Exportar copia», la app genera un archivo con tus datos y abre el menú para compartir del sistema, para que decidas dónde guardarlo. Desde ese momento ese archivo queda bajo tu control. La copia incluye tus ajustes de cotizaciones, pero nunca la clave de EODHD.

## Datos de ejemplo

La opción «Probar con datos de ejemplo» carga movimientos inventados que no corresponden a ninguna persona real. Sus valores nunca se usan para pedir cotizaciones.

## Cómo borrar tus datos

- Dentro de la app: **Ajustes, Borrar todos los datos** (incluye la clave y los precios descargados).
- Desinstalando la app o, en la versión web, borrando los datos del sitio en tu navegador.
- Lo que EODHD guarde de tus consultas depende de tu cuenta allí y de su política de privacidad.

## Menores

La app no está dirigida a menores de 18 años.

## Cambios

Si esta política cambia, se publicará en esta misma dirección con una nueva fecha.

---

# Privacy policy (English)

Cuadre does **not collect or share your data**: there is no server, account, analytics, ads or third-party SDK. The files you import, and everything you enter, are processed and stored only on your device (app-private storage on Android, IndexedDB in your browser for the web version), and Android data is excluded from Google cloud backup and device transfer. The only exception is optional and off by default: online quotes in the Android app. If you turn them on after reading the in-app disclosure, the app requests prices directly from EODHD (https://eodhd.com/financial-apis/privacy-policy), using your own API key stored encrypted with the Android Keystore, and exchange rates from the European Central Bank (https://data.ecb.europa.eu/privacy-statement-ecb-data-portal). It sends only the identifiers of the securities you hold, follow or open (ISIN and ticker symbols), currency codes and, if you use the market search, the text you type in it, always over HTTPS; never amounts, number of shares, balances, transactions or account details, and nothing reaches the developer. Prices are requested when you open or return to the app, never in the background. Backups are created only when you export them yourself and never include the API key. You can delete all data, including the key, in the app (Ajustes, Borrar todos los datos) or by uninstalling it. Contact: jose.gonzalezh@protonmail.com
