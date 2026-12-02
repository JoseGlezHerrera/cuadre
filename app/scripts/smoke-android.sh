#!/usr/bin/env bash
# Prueba de humo en emulador (CI): instala el APK, arranca la app y comprueba que no se cierra, que la web
# llega a estar lista (console.info("cuadre:ready") → logcat «Capacitor/Console») y que no hay errores de
# JavaScript ni de CSP. Deja el logcat y una captura en la carpeta de salida.
#   uso: scripts/smoke-android.sh ruta/app-debug.apk [carpeta-salida]
set -euo pipefail

APK="${1:?uso: smoke-android.sh ruta/app-debug.apk [carpeta-salida]}"
OUT="${2:-smoke}"
PKG="com.joseglezherrera.cuadre"
mkdir -p "$OUT"

adb wait-for-device
adb install -r "$APK"
adb logcat -c
adb shell am start -W -n "$PKG/.MainActivity"

ready=0
for _ in $(seq 1 90); do
  if adb logcat -d -s Capacitor/Console:V | grep -q "cuadre:ready"; then
    ready=1
    break
  fi
  sleep 1
done
sleep 2
adb exec-out screencap -p > "$OUT/arranque.png"

# Atrás en la pantalla principal: la app debe salir al fondo sin fallar (Android 16, «atrás predictivo»)
adb shell input keyevent KEYCODE_BACK
sleep 3
adb logcat -d > "$OUT/logcat.txt"

fail=0
if [ "$ready" -ne 1 ]; then
  echo "::error::La web no llegó a estar lista: falta «cuadre:ready» en logcat"
  fail=1
fi
if grep -E "FATAL EXCEPTION|ANR in $PKG" "$OUT/logcat.txt"; then
  echo "::error::Cierre inesperado o ANR"
  fail=1
fi
if grep -E "Capacitor/Console.*(Uncaught|Content Security Policy|Refused to)" "$OUT/logcat.txt"; then
  echo "::error::Errores de JavaScript o de CSP en la consola de la WebView"
  fail=1
fi
if [ "$fail" -eq 0 ]; then
  echo "Arranque correcto: la app abre, la web está lista y no hay errores."
fi
exit "$fail"
