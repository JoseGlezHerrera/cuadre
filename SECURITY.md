# Seguridad

## Informar de una vulnerabilidad

Escribe a **jose.gonzalezh@protonmail.com** o usa *Report a vulnerability* en la pestaña *Security* del repositorio. Por favor, no abras una issue pública. Responderé en un plazo de 7 días.

Incluye cómo reproducirlo y la versión (Ajustes, al final). No envíes nunca un CSV ni una copia con datos reales: usa los datos de ejemplo de la app o `store/ejemplo-transacciones.csv`.

## Alcance

- La app Android y la app web (`/app/` en GitHub Pages).
- La portada y la política de privacidad publicadas en GitHub Pages.
- Los workflows de GitHub Actions del repositorio.

Cuadre no tiene servidor ni cuentas de usuario: no hay backend que atacar ni datos de terceros guardados en ningún sitio.

## Modelo de seguridad, en breve

- Los datos se procesan y se guardan solo en el dispositivo. La CSP impide conexiones externas y las pruebas E2E fallan si la app hace alguna petición fuera de su origen.
- Toda entrada (CSV, copias de seguridad, rutas) se trata como hostil y se valida antes de usarla.
- Las dependencias se auditan en cada CI (`npm audit`) y Dependabot propone actualizaciones con 7 días de espera.
- Las acciones de GitHub van fijadas por SHA, con permisos mínimos, y se revisan con zizmor y CodeQL.
