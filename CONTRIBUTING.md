# Cómo colaborar con Cuadre

Gracias por echar una mano. Antes de nada, la regla que no se salta nunca: **ni datos reales ni extractos reales**, ni en una incidencia, ni en una prueba, ni en una captura. Usa los datos de ejemplo de la app («Probar con datos de ejemplo») o [`store/ejemplo-transacciones.csv`](store/ejemplo-transacciones.csv), y si necesitas un archivo nuevo, invéntalo.

## Informar de un problema

- **Un fallo**: abre una [incidencia](https://github.com/JoseGlezHerrera/cuadre/issues) con los pasos para reproducirlo, lo que esperabas y lo que pasó, y la versión de la app (Ajustes, al final).
- **Un archivo de tu banco que no se reconoce**: di qué banco es y cómo lo exportaste, y describe la cabecera y las columnas con valores inventados. No adjuntes el archivo.
- **Un fallo de seguridad**: en privado, como explica [SECURITY.md](SECURITY.md). No abras una incidencia pública.

## Preparar el entorno

Requisitos, comandos, pruebas y build de Android: [docs/DESARROLLO.md](docs/DESARROLLO.md#desarrollo).

## Añadir un banco

Para un banco que exporta una tabla (BBVA, Santander, ING...):

1. Crea un `Preset` en `app/src/core/import/`, como `caixabank.ts`: detecta su cabecera y convierte cada fila al modelo canónico (`app/src/core/types.ts`).
2. Añádelo a `PRESETS` en `app/src/core/import/index.ts`.
3. Añade un fixture **inventado** en `app/src/core/import/__tests__/fixtures/` (los existentes salen de `app/scripts/make_import_fixtures.py`) y sus pruebas.

Un estándar que no es una tabla (OFX, CAMT.053) sería un `DocumentImporter` en `DOCUMENTS`, como el de Norma 43 (`n43.ts`).

## Movimientos que la app aún no sabe interpretar

Si al importar aparecen «movimientos que la app aún no sabe interpretar», se cuentan como gasto o ingreso según su signo. Para reconocerlos, añádelos en `app/src/core/import/tr.ts` (códigos de Trade Republic) o en `app/src/core/import/infer.ts` (conceptos de extractos bancarios), con su prueba.

## Antes de abrir un pull request

Lo mismo que comprueba el CI:

```bash
cd app
npm run typecheck
npm test
npm run build:site
npm run test:e2e
```

- Si tocas `android/` o `native/android/`, ejecuta `python3 scripts/harden_android.py`: el CI falla si el proyecto nativo no coincide con lo que genera.
- Si cambias una pantalla que sale en el README, regenera sus imágenes (siempre con los datos de ejemplo): `npx vite build && npx playwright test -c playwright.readme.config.ts`.
