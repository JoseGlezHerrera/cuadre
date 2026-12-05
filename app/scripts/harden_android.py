"""Aplica el endurecimiento de seguridad al proyecto Android generado por `npx cap add android`.

Idempotente: se puede ejecutar varias veces. Uso: python3 scripts/harden_android.py
"""
import json
import re
import shutil
from pathlib import Path

ANDROID = Path(__file__).resolve().parent.parent / "android"
MAIN = ANDROID / "app" / "src" / "main"
NATIVE = Path(__file__).resolve().parent.parent / "native" / "android"
PACKAGE_DIR = MAIN / "java" / "com" / "joseglezherrera" / "cuadre"

# Tipos de archivo con los que Cuadre aparece en «Compartir» y en «Abrir con»: exports de movimientos
# (CSV/TSV y Excel). Ni texto plano ni binarios genéricos, para no salir al compartir cualquier cosa.
SHARE_MIME_TYPES = (
    "text/csv",
    "text/comma-separated-values",
    "text/x-csv",
    "application/csv",
    "application/x-csv",
    "text/tab-separated-values",
    "application/vnd.ms-excel",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
)


SHARE_START = "            <!-- cuadre:compartir · generado por scripts/harden_android.py, no editar a mano -->\n"
SHARE_END = "            <!-- /cuadre:compartir -->\n"
LAUNCHER_END = '                <category android:name="android.intent.category.LAUNCHER" />\n            </intent-filter>\n'
# Bloque de la versión anterior del script (sin marcas): se sustituye por el nuevo
LEGACY_SHARE = re.compile(
    r"\n            <!-- «Compartir → Cuadre».*?</intent-filter>\n\n            <!-- «Abrir con Cuadre».*?</intent-filter>\n",
    re.S,
)


def set_share_filters(manifest: Path) -> None:
    """Filtros de «Compartir → Cuadre» y «Abrir con». Entre marcas, para poder cambiar los tipos sin duplicarlos."""
    mimes = "".join(f'                <data android:mimeType="{m}" />\n' for m in SHARE_MIME_TYPES)
    block = (
        SHARE_START
        + "            <!-- «Compartir → Cuadre» desde la app del banco o de Trade Republic (solo exports de movimientos) -->\n"
        + "            <intent-filter>\n"
        + '                <action android:name="android.intent.action.SEND" />\n'
        + '                <category android:name="android.intent.category.DEFAULT" />\n'
        + mimes
        + "            </intent-filter>\n"
        + "            <!-- «Abrir con Cuadre» desde el gestor de archivos o las descargas (solo content://) -->\n"
        + "            <intent-filter>\n"
        + '                <action android:name="android.intent.action.VIEW" />\n'
        + '                <category android:name="android.intent.category.DEFAULT" />\n'
        + '                <data android:scheme="content" />\n'
        + mimes
        + "            </intent-filter>\n"
        + SHARE_END
    )
    s = manifest.read_text()
    if SHARE_START in s:
        a = s.index(SHARE_START)
        b = s.index(SHARE_END, a) + len(SHARE_END)
        s = s[:a] + block + s[b:]
    else:
        s = LEGACY_SHARE.sub("", s, count=1)
        if LAUNCHER_END not in s:
            raise SystemExit(f"No encuentro el filtro LAUNCHER en {manifest}")
        s = s.replace(LAUNCHER_END, LAUNCHER_END + "\n" + block, 1)
    manifest.write_text(s)


def patch(path: Path, old: str, new: str) -> None:
    s = path.read_text()
    if new in s:
        return
    if old not in s:
        raise SystemExit(f"No encuentro el texto esperado en {path}: {old[:60]!r}")
    path.write_text(s.replace(old, new, 1))


def main() -> None:
    manifest = MAIN / "AndroidManifest.xml"
    patch(
        manifest,
        '<manifest xmlns:android="http://schemas.android.com/apk/res/android">',
        '<manifest xmlns:android="http://schemas.android.com/apk/res/android"\n    xmlns:tools="http://schemas.android.com/tools">',
    )
    # Manifiestos de antes de las cotizaciones en línea: se les añade la configuración de seguridad de red
    m = manifest.read_text()
    before_nsc = '        android:usesCleartextTraffic="false"\n        tools:targetApi="31"'
    if before_nsc in m:
        manifest.write_text(
            m.replace(
                before_nsc,
                '        android:usesCleartextTraffic="false"\n'
                '        android:networkSecurityConfig="@xml/network_security_config"\n        tools:targetApi="31"',
                1,
            )
        )
    patch(
        manifest,
        'android:allowBackup="true"',
        'android:allowBackup="false"\n        android:fullBackupContent="false"\n'
        '        android:dataExtractionRules="@xml/data_extraction_rules"\n'
        '        android:usesCleartextTraffic="false"\n'
        '        android:networkSecurityConfig="@xml/network_security_config"\n        tools:targetApi="31"',
    )
    # Red: tráfico en claro prohibido y solo certificados del sistema (nada de CA instaladas por el usuario)
    (MAIN / "res" / "xml").mkdir(parents=True, exist_ok=True)
    (MAIN / "res" / "xml" / "network_security_config.xml").write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n'
        "<!--\n"
        "  Solo HTTPS (sin tráfico en claro) y solo con las autoridades de certificación del sistema.\n"
        "  Las únicas conexiones son las cotizaciones en línea (opcionales), a eodhd.com y al BCE.\n"
        "  Generado por scripts/harden_android.py, no editar a mano.\n"
        "-->\n"
        "<network-security-config>\n"
        '    <base-config cleartextTrafficPermitted="false">\n'
        "        <trust-anchors>\n"
        '            <certificates src="system" />\n'
        "        </trust-anchors>\n"
        "    </base-config>\n"
        "</network-security-config>\n"
    )
    # Comentario de la versión anterior (cuando la app no se conectaba a nada): se sustituye por el nuevo
    legacy_network = (
        "    <!--\n"
        "      La app no hace peticiones de red: todo se procesa en el dispositivo y la CSP del WebView\n"
        "      bloquea conexiones externas (connect-src 'self'). Se mantiene INTERNET porque el WebView\n"
        "      de Capacitor sirve la app desde https://localhost y algunos WebView fallan sin él.\n"
        "    -->\n"
    )
    m = manifest.read_text()
    if legacy_network in m:
        manifest.write_text(m.replace(legacy_network, "", 1))
    patch(
        manifest,
        '    <!-- Permissions -->\n',
        "    <!-- Permissions -->\n"
        "    <!--\n"
        "      Red: la parte web de la app no puede conectarse a nada (CSP connect-src 'self'). Lo único que sale\n"
        "      son las cotizaciones en línea, opcionales y apagadas por defecto: las pide el plugin nativo\n"
        "      MarketDataPlugin, solo por HTTPS y solo a eodhd.com y al BCE (lista cerrada en MarketRequests.java),\n"
        "      con símbolos e ISIN; nunca importes ni datos de tus cuentas.\n"
        "    -->\n",
    )
    # Recordatorios para importar (@capacitor/local-notifications): avisos locales que no necesitan ser
    # exactos al minuto. Fuera la alarma exacta (permiso especial que Play restringe) y el WAKE_LOCK, que el
    # plugin declara pero no usa. Se quedan POST_NOTIFICATIONS (se pide al activar un aviso) y
    # RECEIVE_BOOT_COMPLETED (para reprogramar los avisos al reiniciar el móvil).
    patch(
        manifest,
        '    <uses-permission android:name="android.permission.INTERNET" />\n',
        '    <uses-permission android:name="android.permission.INTERNET" />\n'
        "    <!-- Recordatorios: avisos locales sin alarmas exactas; el plugin declara permisos que no hacen falta -->\n"
        '    <uses-permission android:name="android.permission.SCHEDULE_EXACT_ALARM" tools:node="remove" />\n'
        '    <uses-permission android:name="android.permission.WAKE_LOCK" tools:node="remove" />\n',
    )
    # Icono de la barra de estado para los avisos: el símbolo de la app (las cuatro barras) en un solo color
    (MAIN / "res" / "drawable" / "ic_stat_cuadre.xml").write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n'
        "<!-- Icono de notificación: el símbolo de Cuadre en un solo color (lo tiñe el sistema). Generado por harden_android.py -->\n"
        '<vector xmlns:android="http://schemas.android.com/apk/res/android"\n'
        '    android:width="24dp"\n    android:height="24dp"\n'
        '    android:viewportWidth="24"\n    android:viewportHeight="24">\n'
        "    <path\n"
        '        android:pathData="M5,18V12M10,18V8M15,18V10M20,18V5"\n'
        '        android:strokeWidth="2.6"\n'
        '        android:strokeColor="#FFFFFFFF"\n'
        '        android:strokeLineCap="round" />\n'
        "</vector>\n"
    )
    # Una sola versión de Kotlin para todos los plugins (Capacitor 8 usa 2.2.20; cada plugin trae la suya por defecto)
    variables = ANDROID / "variables.gradle"
    v = variables.read_text()
    if "kotlin_version" not in v:
        v = v.rstrip()
        if not v.endswith("}"):
            raise SystemExit(f"No encuentro el cierre de ext en {variables}")
        variables.write_text(v[:-1].rstrip("\n") + "\n    kotlin_version = '2.2.20'\n}\n")

    (MAIN / "res" / "xml" / "file_paths.xml").write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n'
        "<!-- Solo se comparte la caché (copia de seguridad temporal al exportar). Nada más es accesible. -->\n"
        "<paths>\n    <cache-path name=\"cache\" path=\".\" />\n</paths>\n"
    )
    domains = "".join(
        f'        <exclude domain="{d}" path="." />\n' for d in ("root", "file", "database", "sharedpref", "external")
    )
    (MAIN / "res" / "xml" / "data_extraction_rules.xml").write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n'
        "<!--\n  Datos financieros: no se copian a la nube de Google ni a otro móvil automáticamente.\n"
        "  El usuario controla sus copias con «Exportar copia» dentro de la app.\n-->\n"
        f"<data-extraction-rules>\n    <cloud-backup>\n{domains}    </cloud-backup>\n"
        f"    <device-transfer>\n{domains}    </device-transfer>\n</data-extraction-rules>\n"
    )

    gradle = ANDROID / "app" / "build.gradle"
    # Versión desde package.json: versionName = "x.y.z", versionCode = x*10000 + y*100 + z
    version = json.loads((ANDROID.parent / "package.json").read_text())["version"]
    major, minor, patch_v = (int(x) for x in version.split("."))
    g = gradle.read_text()
    g = re.sub(r"versionCode \d+", f"versionCode {major * 10000 + minor * 100 + patch_v}", g, count=1)
    g = re.sub(r'versionName "[^"]*"', f'versionName "{version}"', g, count=1)
    gradle.write_text(g)
    patch(
        gradle,
        "    buildTypes {\n        release {\n            minifyEnabled false",
        """    // Firma de release: lee android/keystore.properties (NO se sube al repo). Ver README.
    def keystorePropsFile = rootProject.file("keystore.properties")
    def keystoreProps = new Properties()
    if (keystorePropsFile.exists()) {
        keystorePropsFile.withInputStream { keystoreProps.load(it) }
    }
    signingConfigs {
        release {
            if (keystorePropsFile.exists()) {
                storeFile rootProject.file(keystoreProps["storeFile"])
                storePassword keystoreProps["storePassword"]
                keyAlias keystoreProps["keyAlias"]
                keyPassword keystoreProps["keyPassword"]
            }
        }
    }
    buildTypes {
        release {
            if (keystorePropsFile.exists()) {
                signingConfig signingConfigs.release
            }
            debuggable false
            minifyEnabled false""",
    )

    # Pantalla de inicio (Android 12+) con el azul de la marca y variante para modo oscuro
    res = MAIN / "res"
    (res / "values" / "cuadre_colors.xml").write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="cuadre_splash">#0B4F8A</color>\n</resources>\n'
    )
    (res / "values-night").mkdir(exist_ok=True)
    (res / "values-night" / "cuadre_colors.xml").write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="cuadre_splash">#0F2A47</color>\n</resources>\n'
    )
    patch(
        res / "values" / "styles.xml",
        '<style name="AppTheme.NoActionBarLaunch" parent="Theme.SplashScreen">\n        <item name="android:background">@drawable/splash</item>',
        '<style name="AppTheme.NoActionBarLaunch" parent="Theme.SplashScreen">\n        <item name="android:background">@drawable/splash</item>\n        <item name="windowSplashScreenBackground">@color/cuadre_splash</item>',
    )

    # Plugins nativos propios (su fuente vive en native/android): «Compartir → Cuadre» y cotizaciones en línea.
    # Sus pruebas JUnit (native/android/test) van a src/test y se ejecutan con ./gradlew testDebugUnitTest.
    for java in NATIVE.glob("*.java"):
        shutil.copyfile(java, PACKAGE_DIR / java.name)
    test_dir = ANDROID / "app" / "src" / "test" / "java" / "com" / "joseglezherrera" / "cuadre"
    test_dir.mkdir(parents=True, exist_ok=True)
    for java in (NATIVE / "test").glob("*.java"):
        shutil.copyfile(java, test_dir / java.name)
    main_activity = PACKAGE_DIR / "MainActivity.java"
    # MainActivity de antes de las cotizaciones en línea (solo «Compartir»): se registra también el nuevo plugin
    ma = main_activity.read_text()
    only_share = "        registerPlugin(ShareIntentPlugin.class);\n        super.onCreate(savedInstanceState);\n"
    if only_share in ma:
        main_activity.write_text(
            ma.replace(
                only_share,
                "        registerPlugin(ShareIntentPlugin.class);\n"
                "        registerPlugin(MarketDataPlugin.class);\n"
                "        super.onCreate(savedInstanceState);\n",
                1,
            )
        )
    patch(
        main_activity,
        "import com.getcapacitor.BridgeActivity;\n\npublic class MainActivity extends BridgeActivity {}",
        "import android.os.Bundle;\nimport com.getcapacitor.BridgeActivity;\n\n"
        "public class MainActivity extends BridgeActivity {\n"
        "    @Override\n"
        "    protected void onCreate(Bundle savedInstanceState) {\n"
        "        // Plugins propios (app/native/android): se registran antes de crear el puente\n"
        "        registerPlugin(ShareIntentPlugin.class);\n"
        "        registerPlugin(MarketDataPlugin.class);\n"
        "        super.onCreate(savedInstanceState);\n"
        "    }\n"
        "}",
    )
    set_share_filters(manifest)

    gi = ANDROID / ".gitignore"
    extra = "\n# Firma: nunca al repo\nkeystore.properties\n*.jks\n*.keystore\n"
    if "keystore.properties" not in gi.read_text():
        gi.write_text(gi.read_text() + extra)
    print("Android endurecido")


if __name__ == "__main__":
    main()
