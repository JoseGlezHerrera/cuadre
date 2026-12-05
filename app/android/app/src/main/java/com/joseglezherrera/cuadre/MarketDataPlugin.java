package com.joseglezherrera.cuadre;

import android.app.Activity;
import android.os.Build;
import android.text.InputType;
import android.view.View;
import android.widget.EditText;
import android.widget.FrameLayout;
import androidx.appcompat.app.AlertDialog;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.SocketTimeoutException;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Cotizaciones en línea (opcionales, apagadas por defecto). Hace las peticiones que describe
 * MarketRequests, solo por HTTPS y solo a eodhd.com y al BCE, y añade la clave del proveedor, que:
 * - se escribe en un cuadro nativo (nunca pasa por la parte web de la app),
 * - se guarda cifrada con el Android Keystore (SecretStore),
 * - nunca se registra en logs ni se devuelve.
 * Ningún log en esta clase: ni URLs, ni claves, ni respuestas.
 *
 * Fuente: app/native/android/ (scripts/harden_android.py la copia al proyecto Android).
 */
@CapacitorPlugin(name = "MarketData")
public class MarketDataPlugin extends Plugin {

    static final int MAX_BYTES = 2 * 1024 * 1024;
    private static final int CONNECT_TIMEOUT_MS = 8_000;
    private static final int READ_TIMEOUT_MS = 15_000;

    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private SecretStore secrets;

    private static final class TooBigException extends IOException {
        private static final long serialVersionUID = 1L;
    }

    private static final class Response {
        final int status;
        final String body;

        Response(int status, String body) {
            this.status = status;
            this.body = body;
        }
    }

    @Override
    public void load() {
        secrets = new SecretStore(getContext());
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject r = new JSObject();
        r.put("hasKey", secrets.has());
        call.resolve(r);
    }

    @PluginMethod
    public void clearKey(PluginCall call) {
        io.execute(() -> {
            secrets.clear();
            call.resolve();
        });
    }

    /** Cuadro nativo para pegar la clave. Se comprueba con la cuenta del proveedor (0 llamadas) antes de guardarla. */
    @PluginMethod
    public void promptKey(PluginCall call) {
        final Activity activity = getActivity();
        if (activity == null) {
            call.reject("Sin pantalla", "UNAVAILABLE");
            return;
        }
        activity.runOnUiThread(() -> {
            final EditText input = new EditText(activity);
            input.setSingleLine(true);
            input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
            if (Build.VERSION.SDK_INT >= 26) input.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
            input.setHint("Pega aquí tu clave de EODHD");
            final int pad = Math.round(20 * activity.getResources().getDisplayMetrics().density);
            final FrameLayout box = new FrameLayout(activity);
            box.setPadding(pad, pad / 2, pad, 0);
            box.addView(input);
            final boolean[] answered = { false };
            new AlertDialog.Builder(activity)
                .setTitle("Clave de EODHD")
                .setMessage("Se guarda cifrada en este móvil y solo se envía a eodhd.com, para pedir cotizaciones.")
                .setView(box)
                .setPositiveButton("Guardar", (d, w) -> {
                    answered[0] = true;
                    final String key = input.getText().toString().trim();
                    input.getText().clear();
                    io.execute(() -> verifyAndSave(call, key));
                })
                .setNegativeButton("Cancelar", (d, w) -> {
                    answered[0] = true;
                    keyResult(call, false, "cancelled", null);
                })
                .setOnDismissListener((d) -> {
                    if (!answered[0]) {
                        answered[0] = true;
                        keyResult(call, false, "cancelled", null);
                    }
                })
                .show();
        });
    }

    private void verifyAndSave(PluginCall call, String key) {
        if (!MarketRequests.validKey(key)) {
            keyResult(call, false, "format", null);
            return;
        }
        JSObject account = null;
        try {
            Response r = get(MarketRequests.build("eodhd.user", EMPTY_ARGS), key);
            if (r.status == 401 || r.status == 403) {
                keyResult(call, false, "unauthorized", null);
                return;
            }
            if (r.status == 200) account = quotaOnly(r.body);
        } catch (IOException | RuntimeException e) {
            // Sin conexión: se guarda igualmente y se comprobará en la próxima actualización
        }
        try {
            secrets.put(key);
            keyResult(call, true, null, account);
        } catch (GeneralSecurityException | IOException | RuntimeException e) {
            // El Keystore de algunos móviles lanza ProviderException (no comprobada)
            keyResult(call, false, "storage", null);
        }
    }

    private static void keyResult(PluginCall call, boolean saved, String error, JSObject account) {
        JSObject r = new JSObject();
        r.put("saved", saved);
        if (error != null) r.put("error", error);
        if (account != null) r.put("account", account);
        call.resolve(r);
    }

    /** De la cuenta solo sale la cuota: ni nombre ni correo llegan a la interfaz. */
    private static JSObject quotaOnly(String body) {
        try {
            JSONObject j = new JSONObject(body);
            JSObject out = new JSObject();
            for (String k : new String[] { "apiRequests", "dailyRateLimit", "extraLimit" }) {
                Object v = j.opt(k);
                if (v instanceof Integer || v instanceof Long) out.put(k, ((Number) v).longValue());
            }
            for (String k : new String[] { "apiRequestsDate", "subscriptionMode" }) {
                Object v = j.opt(k);
                if (v instanceof String && ((String) v).length() <= 20) out.put(k, (String) v);
            }
            return out;
        } catch (JSONException e) {
            return null;
        }
    }

    @PluginMethod
    public void request(PluginCall call) {
        final String endpoint = call.getString("endpoint", "");
        final JSObject args = call.getObject("args", new JSObject());
        io.execute(() -> {
            final MarketRequests.Built built;
            try {
                built = MarketRequests.build(endpoint, new JsArgs(args));
            } catch (IllegalArgumentException e) {
                call.reject("Petición no permitida", "INVALID_REQUEST");
                return;
            }
            String key = null;
            if (built.needsKey) {
                key = secrets.get();
                if (key == null) {
                    call.reject("Falta la clave", "NO_KEY");
                    return;
                }
            }
            try {
                Response r = get(built, key);
                JSObject out = new JSObject();
                out.put("status", r.status);
                out.put("body", r.body);
                call.resolve(out);
            } catch (TooBigException e) {
                call.reject("Respuesta demasiado grande", "TOO_BIG");
            } catch (SocketTimeoutException e) {
                call.reject("Tiempo agotado", "TIMEOUT");
            } catch (IOException e) {
                call.reject("Sin conexión", "OFFLINE");
            } catch (RuntimeException e) {
                // Nunca dejar la llamada sin respuesta (la interfaz se quedaría esperando)
                call.reject("Error inesperado", "FAILED");
            }
        });
    }

    /** GET por HTTPS a un host de la lista, sin seguir redirecciones, con tiempo y tamaño acotados. */
    private static Response get(MarketRequests.Built b, String key) throws IOException {
        URL url = URI.create(MarketRequests.urlWithKey(b, key)).toURL();
        if (!"https".equals(url.getProtocol()) || !MarketRequests.HOSTS.contains(url.getHost()) || !b.host.equals(url.getHost())) {
            throw new IOException("host no permitido");
        }
        HttpsURLConnection c = (HttpsURLConnection) url.openConnection();
        try {
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(CONNECT_TIMEOUT_MS);
            c.setReadTimeout(READ_TIMEOUT_MS);
            c.setUseCaches(false);
            c.setRequestMethod("GET");
            c.setRequestProperty("Accept", b.accept);
            // Fijo: el de serie de Android dice el modelo del móvil y la versión del sistema
            c.setRequestProperty("User-Agent", "Cuadre-Android");
            int status = c.getResponseCode();
            InputStream in = status >= HttpURLConnection.HTTP_BAD_REQUEST ? c.getErrorStream() : c.getInputStream();
            return new Response(status, in == null ? "" : readLimited(in));
        } finally {
            c.disconnect();
        }
    }

    private static String readLimited(InputStream in) throws IOException {
        try (InputStream s = in) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[16 * 1024];
            int total = 0;
            for (int n; (n = s.read(buf)) != -1; ) {
                total += n;
                if (total > MAX_BYTES) throw new TooBigException();
                out.write(buf, 0, n);
            }
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private static final MarketRequests.Args EMPTY_ARGS = new MarketRequests.Args() {
        @Override
        public String string(String key) {
            return null;
        }

        @Override
        public List<String> strings(String key) {
            return null;
        }

        @Override
        public Integer integer(String key) {
            return null;
        }
    };

    /** Argumentos de la interfaz: solo texto y enteros; cualquier otra cosa es «no válido». */
    private static final class JsArgs implements MarketRequests.Args {
        private final JSObject o;

        JsArgs(JSObject o) {
            this.o = o;
        }

        @Override
        public String string(String key) {
            Object v = o.opt(key);
            return v instanceof String ? (String) v : null;
        }

        @Override
        public List<String> strings(String key) {
            JSONArray a = o.optJSONArray(key);
            if (a == null) return null;
            List<String> out = new ArrayList<>();
            for (int i = 0; i < a.length(); i++) {
                Object v = a.opt(i);
                if (!(v instanceof String)) return null;
                out.add((String) v);
            }
            return out;
        }

        @Override
        public Integer integer(String key) {
            Object v = o.opt(key);
            if (v instanceof Integer) return (Integer) v;
            if (v instanceof Long && (Long) v <= Integer.MAX_VALUE && (Long) v >= Integer.MIN_VALUE) return ((Long) v).intValue();
            return null;
        }
    }

    @Override
    protected void handleOnDestroy() {
        io.shutdownNow();
        super.handleOnDestroy();
    }
}
