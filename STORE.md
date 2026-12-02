# Publicar Cuadre en Google Play

## Ya preparado en el repo

| Requisito | Estado |
|---|---|
| Nivel de API objetivo | `targetSdk 36` (Android 16), exigido a apps nuevas y actualizaciones desde el 31-8-2026. `minSdk 24` |
| Paquete y firma | AAB firmado con `release.yml` al subir la etiqueta `vX.Y.Z` (ver README). Sin bibliotecas nativas, así que cumple el requisito de páginas de 16 KB |
| Permisos | Solo `INTERNET` (plantilla de Capacitor). La app no lo usa: no hay ninguna conexión externa |
| Copias y datos | `allowBackup=false`, `dataExtractionRules` sin nada que copiar, almacenamiento privado |
| Icono | `store/play-icon-512.png` (512 × 512) e icono adaptativo con capa monocroma (iconos temáticos) |
| Gráfico destacado | `store/play-feature-1024x500.png` |
| Capturas de móvil | `store/screenshots/` (8 de 1080 × 1920, en claro y oscuro, con datos inventados) |
| Política de privacidad | Dentro de la app (Ajustes, Política de privacidad) y en <https://joseglezherrera.github.io/cuadre/privacidad.html> |
| Arranque estable | CI instala el APK en un emulador Android 16 y falla ante cierres, ANR o errores de JavaScript o CSP |

Para regenerar capturas y gráficos: `cd app && npm run store:screenshots && python3 scripts/make_web_images.py`. **Nunca uses tus datos reales en capturas.**

## Pasos de tu lado

### 1. Cuenta

- Cuenta de desarrollador en Play Console: pago único de 25 $ y verificación de identidad (es también la verificación de desarrollador de Android).
- **Prueba cerrada obligatoria**: las cuentas personales creadas después del 13-11-2023 necesitan al menos **12 testers apuntados durante 14 días seguidos** antes de pedir acceso a producción. El track interno no cuenta. Busca entre 15 y 20 testers por si alguno se da de baja, y pídeles que la usen de verdad.

### 2. Crear la app

Idioma predeterminado español (España), tipo *App*, *Gratis*. Categoría **Finanzas**. Correo de contacto: jose.gonzalezh@protonmail.com.

### 3. Ficha de Play Store

**Nombre** (26/30): `Cuadre: gastos e inversión`

**Descripción breve** (76/80): `Tus gastos, tu cartera y tu Renta desde el CSV de tu bróker, sin servidores.`

**Descripción completa**:

```
Cuadre convierte el CSV de movimientos de tu cuenta en un resumen claro de tus finanzas, sin conectar tu banco y sin que tus datos salgan del móvil.

Cada mes, de un vistazo
• Lo que te ha sobrado (o faltado), con ingresos, gastos, lo invertido y tu saldo
• Avisos útiles: en qué categoría estás gastando más que de costumbre
• Tus últimos seis meses en un gráfico

Tus movimientos, en orden
• Categorías automáticas que puedes corregir y convertir en reglas
• Buscador, filtros y totales por día
• Los traspasos entre tus propias cuentas no cuentan como gasto

¿Y si vendo hoy?
• Lo que entraría en tu cuenta y tu beneficio neto, ya con la comisión del bróker y el IRPF del ahorro
• El precio para no perder dinero y el necesario para ganar lo que te propongas
• Aviso de la regla de los dos meses

Tu Renta
• Intereses, dividendos y ganancias o pérdidas por FIFO
• Cuota estimada del ahorro, con tu tramo y dónde empieza el siguiente

Privacidad de verdad
Sin registro, sin servidores, sin publicidad y sin analítica: todo se procesa en tu dispositivo. Tus datos quedan fuera de la copia automática en la nube y solo exportas una copia cuando tú quieres.

Pruébala sin importar nada con los datos de ejemplo.

Compatible con el archivo de exportación de transacciones (CSV) de Trade Republic. Cuadre es una app independiente y no está afiliada, patrocinada ni respaldada por Trade Republic Bank GmbH. Los cálculos son orientativos y no constituyen asesoramiento financiero ni fiscal.
```

**Marca registrada**: no uses «Trade Republic» en el nombre, el icono ni las capturas. En la descripción, solo para indicar compatibilidad y siempre con el aviso de no afiliación.

### 4. Contenido de la app (Política → Contenido de la app)

| Formulario | Respuesta |
|---|---|
| Política de privacidad | `https://joseglezherrera.github.io/cuadre/privacidad.html` (publicada por `pages.yml`) |
| Anuncios | No contiene anuncios |
| Acceso a la app | Toda la funcionalidad está disponible sin acceso especial. Nota para revisores: «En la primera pantalla, pulsa *Probar con datos de ejemplo*. También puedes importar el archivo https://raw.githubusercontent.com/JoseGlezHerrera/cuadre/main/store/ejemplo-transacciones.csv» |
| Clasificación de contenido | Cuestionario IARC: app de utilidad o productividad, sin violencia, sexo, apuestas ni interacción entre usuarios |
| Público objetivo | 18 años o más |
| **Seguridad de los datos** | **No se recogen ni se comparten datos de usuario.** Todo se procesa en el dispositivo y no hay servidor. Exportar una copia usa el menú de compartir del sistema por decisión del usuario, que no cuenta como «compartir» en este formulario |
| **Funciones financieras** | Obligatorio para todas las apps. Cuadre no da préstamos ni crédito, no mueve dinero, no ejecuta operaciones, no custodia activos ni vende seguros: analiza en el dispositivo un archivo que aporta el usuario. Lo coherente es *My app doesn't provide any financial features*. Si al leer las opciones ves una que encaje mejor (herramientas de seguimiento sin operar), usa *Other* con esa misma explicación. No marques trading ni gestión de carteras: implican servicios de inversión y piden licencias |
| Apps gubernamentales, de salud o de noticias | No |

### 5. Primera versión

1. En *Configuración de la app → Integridad de la app*, deja activado **Play App Signing** (Google guarda la clave final y la tuya es la de subida).
2. Configura los secretos de firma en GitHub y sube la etiqueta (README, «Versión firmada para Google Play»). Descarga `cuadre-aab` de la ejecución de *Release*.
3. *Pruebas → Prueba cerrada → Crear versión* y sube el `.aab`. La primera vez es manual; después se puede automatizar con la API de Play.
4. Añade a los testers (lista de correo o Grupo de Google) y comparte el enlace de inscripción.
5. Tras 14 días con al menos 12 testers: **Solicitar acceso a producción**. Responde con detalle qué probaron y qué cambiaste gracias a ellos.

### 6. Cada actualización

1. Sube `version` en `app/package.json` y ejecuta `python3 scripts/harden_android.py` (actualiza `versionCode`).
2. Comprueba que CI está en verde.
3. `git tag vX.Y.Z && git push origin vX.Y.Z` y sube el AAB.
4. Cada agosto, Play sube el nivel de API exigido: revisa `targetSdkVersion` en `app/android/variables.gradle`.
