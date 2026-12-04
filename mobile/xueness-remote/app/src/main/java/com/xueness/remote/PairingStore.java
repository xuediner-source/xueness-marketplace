package com.xueness.remote;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * The paired computer: its name, port, addresses, certificate fingerprint and the device token. The token is
 * encrypted with an AES key that never leaves the Android Keystore, so the app's files alone do not reveal it.
 */
final class PairingStore {
    static final class Pairing {
        final String name, fingerprint, token;
        final int port;
        final String[] lan, tailscale;
        Pairing(String name, int port, String[] lan, String[] tailscale, String fingerprint, String token) {
            this.name = name; this.port = port; this.lan = lan; this.tailscale = tailscale; this.fingerprint = fingerprint; this.token = token;
        }
    }

    private static final String KEY_ALIAS = "xueness-remote-token";
    private final SharedPreferences prefs;

    PairingStore(Context context) { prefs = context.getSharedPreferences("pairing", Context.MODE_PRIVATE); }

    private static SecretKey key() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (!store.containsAlias(KEY_ALIAS)) {
            KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
            generator.init(new KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build());
            generator.generateKey();
        }
        return (SecretKey) store.getKey(KEY_ALIAS, null);
    }

    void save(Pairing pairing) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key());
        byte[] sealed = cipher.doFinal(pairing.token.getBytes(StandardCharsets.UTF_8));
        prefs.edit()
            .putString("name", pairing.name).putInt("port", pairing.port)
            .putString("lan", String.join(",", pairing.lan)).putString("tailscale", String.join(",", pairing.tailscale))
            .putString("fingerprint", pairing.fingerprint)
            .putString("iv", Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP))
            .putString("token", Base64.encodeToString(sealed, Base64.NO_WRAP))
            .apply();
    }

    /** The saved pairing, or null when there is none (or the token can no longer be decrypted). */
    Pairing load() {
        String sealed = prefs.getString("token", null), iv = prefs.getString("iv", null), fingerprint = prefs.getString("fingerprint", null);
        if (sealed == null || iv == null || fingerprint == null) return null;
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, Base64.decode(iv, Base64.NO_WRAP)));
            String token = new String(cipher.doFinal(Base64.decode(sealed, Base64.NO_WRAP)), StandardCharsets.UTF_8);
            return new Pairing(prefs.getString("name", ""), prefs.getInt("port", 18430), split(prefs.getString("lan", "")),
                split(prefs.getString("tailscale", "")), fingerprint, token);
        } catch (Exception e) {
            return null;
        }
    }

    void clear() { prefs.edit().clear().apply(); }

    private static String[] split(String value) { return value == null || value.isEmpty() ? new String[0] : value.split(","); }
}
