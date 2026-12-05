package com.joseglezherrera.cuadre;

import android.annotation.SuppressLint;
import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * La clave del proveedor de cotizaciones, cifrada con AES-GCM y una llave del Android Keystore que no se
 * puede sacar del móvil. El texto cifrado vive en las preferencias privadas de la app, que no entran en la
 * copia de Google ni en la transferencia a otro móvil (data_extraction_rules.xml). Nunca se registra en logs
 * ni se devuelve a la interfaz.
 *
 * Fuente: app/native/android/ (scripts/harden_android.py la copia al proyecto Android).
 */
final class SecretStore {

    private static final String PREFS = "cuadre_secretos";
    private static final String ENTRY = "eodhd";
    private static final String ALIAS = "cuadre-clave-eodhd";
    private static final String KEYSTORE = "AndroidKeyStore";
    private static final String TRANSFORMATION = "AES/GCM/NoPadding";
    private static final int TAG_BITS = 128;

    private final SharedPreferences prefs;

    SecretStore(Context context) {
        this.prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    synchronized boolean has() {
        return prefs.contains(ENTRY);
    }

    // commit(): se llama desde un hilo de fondo y hay que saber si se guardó
    @SuppressLint("ApplySharedPref")
    synchronized void put(String secret) throws GeneralSecurityException, IOException {
        Cipher cipher = Cipher.getInstance(TRANSFORMATION);
        cipher.init(Cipher.ENCRYPT_MODE, key());
        byte[] iv = cipher.getIV();
        byte[] sealed = cipher.doFinal(secret.getBytes(StandardCharsets.UTF_8));
        String value = Base64.encodeToString(iv, Base64.NO_WRAP) + ":" + Base64.encodeToString(sealed, Base64.NO_WRAP);
        if (!prefs.edit().putString(ENTRY, value).commit()) throw new IOException("no se pudo guardar");
    }

    /** null si no hay clave o si ya no se puede descifrar (llave del Keystore invalidada): entonces se borra. */
    synchronized String get() {
        String value = prefs.getString(ENTRY, null);
        if (value == null) return null;
        try {
            int sep = value.indexOf(':');
            if (sep <= 0) throw new GeneralSecurityException("formato");
            byte[] iv = Base64.decode(value.substring(0, sep), Base64.NO_WRAP);
            byte[] sealed = Base64.decode(value.substring(sep + 1), Base64.NO_WRAP);
            Cipher cipher = Cipher.getInstance(TRANSFORMATION);
            cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(TAG_BITS, iv));
            return new String(cipher.doFinal(sealed), StandardCharsets.UTF_8);
        } catch (GeneralSecurityException | IOException | RuntimeException e) {
            // Llave invalidada, datos dañados o ProviderException del Keystore: se olvida la clave
            clear();
            return null;
        }
    }

    @SuppressLint("ApplySharedPref")
    synchronized void clear() {
        prefs.edit().remove(ENTRY).commit();
        try {
            KeyStore ks = KeyStore.getInstance(KEYSTORE);
            ks.load(null);
            if (ks.containsAlias(ALIAS)) ks.deleteEntry(ALIAS);
        } catch (GeneralSecurityException | IOException | RuntimeException ignored) {
            // Sin llave que borrar: no pasa nada
        }
    }

    private static SecretKey key() throws GeneralSecurityException, IOException {
        KeyStore ks = KeyStore.getInstance(KEYSTORE);
        ks.load(null);
        if (ks.containsAlias(ALIAS)) {
            KeyStore.Entry entry = ks.getEntry(ALIAS, null);
            if (entry instanceof KeyStore.SecretKeyEntry) return ((KeyStore.SecretKeyEntry) entry).getSecretKey();
            ks.deleteEntry(ALIAS);
        }
        KeyGenerator gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE);
        gen.init(
            new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build());
        return gen.generateKey();
    }
}
