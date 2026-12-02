package com.joseglezherrera.cuadre;

import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.OpenableColumns;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * «Compartir → Cuadre» y «Abrir con Cuadre»: recibe el archivo de movimientos que otra app (Trade Republic,
 * la del banco, el gestor de archivos) le pasa a Cuadre, lo lee en el dispositivo y se lo entrega a la
 * interfaz, que lo importa como si se hubiera elegido con «Importar». Sin red y sin guardar copias.
 *
 * Fuente: app/native/android/ (scripts/harden_android.py la copia al proyecto Android).
 */
@CapacitorPlugin(name = "ShareIntent")
public class ShareIntentPlugin extends Plugin {

    /** El mismo límite que aplica la interfaz a cualquier archivo. */
    static final int MAX_BYTES = 10 * 1024 * 1024;

    private final ExecutorService io = Executors.newSingleThreadExecutor();

    private static final class TooBigException extends IOException {
        private static final long serialVersionUID = 1L;
    }

    /** Llega tanto al abrir la app desde «Compartir» como con la app ya abierta (singleTask). */
    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        if (intent == null) return;
        // Reabierta desde «Recientes»: Android repite el intent original; ese archivo ya se importó
        if ((intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return;
        final String action = intent.getAction();
        final Uri uri;
        final String text;
        if (Intent.ACTION_SEND.equals(action)) {
            uri = streamOf(intent);
            CharSequence t = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
            text = uri == null && t != null ? t.toString() : null;
        } else if (Intent.ACTION_VIEW.equals(action)) {
            uri = intent.getData();
            text = null;
        } else {
            return;
        }
        if (uri == null && text == null) return;
        // Consumido: si la actividad se recrea, no se vuelve a procesar
        if (getActivity() != null) getActivity().setIntent(new Intent(Intent.ACTION_MAIN));
        final String type = intent.getType();
        io.execute(() -> deliver(uri, text, type));
    }

    @SuppressWarnings("deprecation")
    private static Uri streamOf(Intent intent) {
        if (Build.VERSION.SDK_INT >= 33) return intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri.class);
        return intent.getParcelableExtra(Intent.EXTRA_STREAM);
    }

    private void deliver(Uri uri, String text, String type) {
        try {
            final byte[] bytes;
            final String name;
            if (uri != null) {
                // Solo contenido que otra app comparte explícitamente: ni rutas file:// ni archivos propios de Cuadre
                if (!ContentResolver.SCHEME_CONTENT.equals(uri.getScheme())) {
                    error("Ese archivo no se puede abrir así. Guárdalo y elígelo con «Importar».");
                    return;
                }
                String ownProvider = getContext().getPackageName() + ".fileprovider";
                if (ownProvider.equals(uri.getAuthority())) return;
                name = displayName(uri);
                bytes = readLimited(uri);
            } else {
                bytes = text.getBytes(StandardCharsets.UTF_8);
                if (bytes.length > MAX_BYTES) throw new TooBigException();
                name = "movimientos-compartidos.csv";
            }
            JSObject data = new JSObject();
            data.put("name", name);
            data.put("mimeType", type == null ? "" : type);
            data.put("data", Base64.encodeToString(bytes, Base64.NO_WRAP));
            // Se conserva hasta que la interfaz escuche (al abrir la app en frío aún no está lista)
            notifyListeners("fileReceived", data, true);
        } catch (TooBigException e) {
            error("El archivo pesa más de 10 MB: no parece un export de movimientos.");
        } catch (SecurityException e) {
            error("Cuadre no tiene permiso para leer ese archivo. Guárdalo y elígelo con «Importar».");
        } catch (Exception e) {
            error("No se pudo leer el archivo compartido. Guárdalo y elígelo con «Importar».");
        }
    }

    private void error(String message) {
        JSObject data = new JSObject();
        data.put("message", message);
        notifyListeners("fileError", data, true);
    }

    private byte[] readLimited(Uri uri) throws IOException {
        try (InputStream in = getContext().getContentResolver().openInputStream(uri)) {
            if (in == null) throw new IOException("sin datos");
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[64 * 1024];
            int total = 0;
            for (int n; (n = in.read(buf)) != -1; ) {
                total += n;
                if (total > MAX_BYTES) throw new TooBigException();
                out.write(buf, 0, n);
            }
            return out.toByteArray();
        }
    }

    private String displayName(Uri uri) {
        try (Cursor c = getContext().getContentResolver().query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                String name = c.getString(c.getColumnIndexOrThrow(OpenableColumns.DISPLAY_NAME));
                if (name != null && !name.isEmpty()) return name;
            }
        } catch (Exception ignored) {
            // Sin nombre no pasa nada: el formato se reconoce por el contenido
        }
        return "archivo-compartido";
    }

    @Override
    protected void handleOnDestroy() {
        io.shutdown();
        super.handleOnDestroy();
    }
}
