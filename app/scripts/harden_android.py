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
# (CSV/TSV y Excel 97-2003). Ni texto plano ni binarios genéricos, para no salir al compartir cualquier cosa.
SHARE_MIME_TYPES = (
    "text/csv",
    "text/comma-separated-values",
    "text/x-csv",
    "application/csv",
    "application/x-csv",
    "text/tab-separated-values",
    "application/vnd.ms-excel",
)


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
    patch(
        manifest,
        'android:allowBackup="true"',
        'android:allowBackup="false"\n        android:fullBackupContent="false"\n'
        '        android:dataExtractionRules="@xml/data_extraction_rules"\n'
        '        android:usesCleartextTraffic="false"\n        tools:targetApi="31"',
    )
    patch(
        manifest,
        '    <!-- Permissions -->\n',
        "    <!-- Permissions -->\n"
        "    <!--\n"
        "      La app no hace peticiones de red: todo se procesa en el dispositivo y la CSP del WebView\n"
        "      bloquea conexiones externas (connect-src 'self'). Se mantiene INTERNET porque el WebView\n"
        "      de Capacitor sirve la app desde https://localhost y algunos WebView fallan sin él.\n"
        "    -->\n",
    )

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

    # «Compartir → Cuadre»: plugin nativo propio (su fuente vive en native/android) y filtros de intents
    for java in NATIVE.glob("*.java"):
        shutil.copyfile(java, PACKAGE_DIR / java.name)
    patch(
        PACKAGE_DIR / "MainActivity.java",
        "import com.getcapacitor.BridgeActivity;\n\npublic class MainActivity extends BridgeActivity {}",
        "import android.os.Bundle;\nimport com.getcapacitor.BridgeActivity;\n\n"
        "public class MainActivity extends BridgeActivity {\n"
        "    @Override\n"
        "    protected void onCreate(Bundle savedInstanceState) {\n"
        "        // Plugins propios (app/native/android): se registran antes de crear el puente\n"
        "        registerPlugin(ShareIntentPlugin.class);\n"
        "        super.onCreate(savedInstanceState);\n"
        "    }\n"
        "}",
    )
    mimes = "".join(f'                <data android:mimeType="{m}" />\n' for m in SHARE_MIME_TYPES)
    patch(
        manifest,
        '                <category android:name="android.intent.category.LAUNCHER" />\n            </intent-filter>\n',
        '                <category android:name="android.intent.category.LAUNCHER" />\n            </intent-filter>\n\n'
        "            <!-- «Compartir → Cuadre» desde la app del banco o de Trade Republic (solo exports de movimientos) -->\n"
        "            <intent-filter>\n"
        '                <action android:name="android.intent.action.SEND" />\n'
        '                <category android:name="android.intent.category.DEFAULT" />\n'
        f"{mimes}"
        "            </intent-filter>\n\n"
        "            <!-- «Abrir con Cuadre» desde el gestor de archivos o las descargas (solo content://) -->\n"
        "            <intent-filter>\n"
        '                <action android:name="android.intent.action.VIEW" />\n'
        '                <category android:name="android.intent.category.DEFAULT" />\n'
        '                <data android:scheme="content" />\n'
        f"{mimes}"
        "            </intent-filter>\n",
    )

    gi = ANDROID / ".gitignore"
    extra = "\n# Firma: nunca al repo\nkeystore.properties\n*.jks\n*.keystore\n"
    if "keystore.properties" not in gi.read_text():
        gi.write_text(gi.read_text() + extra)
    print("Android endurecido")


if __name__ == "__main__":
    main()
