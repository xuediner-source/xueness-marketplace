package com.xueness.remote;

import android.annotation.SuppressLint;
import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyPermanentlyInvalidatedException;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.InvalidKeyException;
import java.security.Key;
import java.security.KeyStore;
import java.security.ProviderException;
import java.security.UnrecoverableKeyException;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * The paired computer: its name, port, addresses, certificate fingerprint and the device token.
 * The full pairing JSON is authenticated-encrypted (AES-256-GCM + AAD) with a key held in Android Keystore,
 * so neither the device token nor the pinning metadata can be read or tampered with in app preferences.
 */
final class PairingStore {
    static final class Pairing {
        final String name, fingerprint, token;
        final int port;
        final String[] lan, tailscale;

        Pairing(String name, int port, String[] lan, String[] tailscale, String fingerprint, String token) {
            this.name = name;
            this.port = port;
            this.lan = lan;
            this.tailscale = tailscale;
            this.fingerprint = fingerprint;
            this.token = token;
        }
    }

    private static final String KEY_ALIAS = "xueness-remote-token";
    private static final String KEY_PAYLOAD = "payload_v1";
    private static final String KEY_IV = "iv_v1";
    private static final byte[] AAD = "xueness-remote:pairing:v1".getBytes(StandardCharsets.UTF_8);
    private static final Object KEY_LOCK = new Object();

    private final SharedPreferences prefs;

    PairingStore(Context context) {
        prefs = context.getSharedPreferences("pairing", Context.MODE_PRIVATE);
    }

    private static SecretKey key(boolean regenerate) throws Exception {
        synchronized (KEY_LOCK) {
            KeyStore store = KeyStore.getInstance("AndroidKeyStore");
            store.load(null);
            if (regenerate) {
                try {
                    if (store.containsAlias(KEY_ALIAS)) store.deleteEntry(KEY_ALIAS);
                } catch (Exception ignored) {
                }
            } else if (store.containsAlias(KEY_ALIAS)) {
                Key existing = store.getKey(KEY_ALIAS, null);
                if (existing instanceof SecretKey secret) return secret;
                try {
                    store.deleteEntry(KEY_ALIAS);
                } catch (Exception ignored) {
                }
            }
            KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
            generator.init(new KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build());
            return generator.generateKey();
        }
    }

    void save(Pairing pairing) throws Exception {
        Pairing validated = validate(pairing);
        if (validated == null) throw new IllegalArgumentException("invalid pairing");
        byte[] plaintext = toJson(validated).toString().getBytes(StandardCharsets.UTF_8);

        Cipher cipher;
        byte[] sealed;
        try {
            cipher = initEncryptCipher(false);
            sealed = cipher.doFinal(plaintext);
        } catch (KeyPermanentlyInvalidatedException e) {
            cipher = initEncryptCipher(true);
            sealed = cipher.doFinal(plaintext);
        } catch (UnrecoverableKeyException | InvalidKeyException | ProviderException | IllegalStateException e) {
            cipher = initEncryptCipher(true);
            sealed = cipher.doFinal(plaintext);
        }

        boolean committed = prefs.edit()
            .clear()
            .putString(KEY_IV, Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP))
            .putString(KEY_PAYLOAD, Base64.encodeToString(sealed, Base64.NO_WRAP))
            .commit();
        if (!committed) throw new IOException("failed to persist pairing");
    }

    private static Cipher initEncryptCipher(boolean regenerate) throws Exception {
        SecretKey secret = key(regenerate);
        if (secret == null) throw new InvalidKeyException("keystore returned null key");
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, secret);
        cipher.updateAAD(AAD);
        return cipher;
    }

    /** The saved pairing, or null when none exists or stored data is corrupt/invalid. */
    Pairing load() {
        String payload = prefs.getString(KEY_PAYLOAD, null);
        String iv = prefs.getString(KEY_IV, null);
        if (payload != null && iv != null) {
            try {
                SecretKey secret = key(false);
                if (secret == null) throw new InvalidKeyException("missing key");
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.DECRYPT_MODE, secret, new GCMParameterSpec(128, Base64.decode(iv, Base64.NO_WRAP)));
                cipher.updateAAD(AAD);
                String jsonText = new String(cipher.doFinal(Base64.decode(payload, Base64.NO_WRAP)), StandardCharsets.UTF_8);
                Pairing parsed = validate(fromJson(new JSONObject(jsonText)));
                if (parsed == null) {
                    clear();
                    return null;
                }
                return parsed;
            } catch (Exception e) {
                clear();
                return null;
            }
        }
        return loadLegacyAndMigrate();
    }

    private Pairing loadLegacyAndMigrate() {
        String sealed = prefs.getString("token", null);
        String iv = prefs.getString("iv", null);
        String fingerprint = prefs.getString("fingerprint", null);
        if (sealed == null && iv == null && fingerprint == null) return null;
        if (sealed == null || iv == null || fingerprint == null) {
            clear();
            return null;
        }
        try {
            SecretKey secret = key(false);
            if (secret == null) throw new InvalidKeyException("missing key");
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, secret, new GCMParameterSpec(128, Base64.decode(iv, Base64.NO_WRAP)));
            String token = new String(cipher.doFinal(Base64.decode(sealed, Base64.NO_WRAP)), StandardCharsets.UTF_8);
            Pairing legacy = validate(new Pairing(
                prefs.getString("name", ""),
                prefs.getInt("port", 18430),
                split(prefs.getString("lan", "")),
                split(prefs.getString("tailscale", "")),
                fingerprint,
                token
            ));
            if (legacy == null) {
                clear();
                return null;
            }
            try {
                save(legacy);
            } catch (Exception ignored) {
            }
            return legacy;
        } catch (Exception e) {
            clear();
            return null;
        }
    }

    @SuppressLint("ApplySharedPref")
    void clear() {
        prefs.edit().clear().commit();
    }

    private static JSONObject toJson(Pairing p) throws Exception {
        JSONObject obj = new JSONObject();
        obj.put("name", p.name);
        obj.put("port", p.port);
        obj.put("lan", toJsonArray(p.lan));
        obj.put("tailscale", toJsonArray(p.tailscale));
        obj.put("fingerprint", p.fingerprint);
        obj.put("token", p.token);
        return obj;
    }

    private static JSONArray toJsonArray(String[] items) {
        JSONArray arr = new JSONArray();
        if (items != null) for (String item : items) arr.put(item);
        return arr;
    }

    private static Pairing fromJson(JSONObject obj) {
        return new Pairing(
            obj.optString("name", ""),
            obj.optInt("port", -1),
            fromJsonArray(obj.optJSONArray("lan")),
            fromJsonArray(obj.optJSONArray("tailscale")),
            obj.optString("fingerprint", ""),
            obj.optString("token", "")
        );
    }

    private static String[] fromJsonArray(JSONArray arr) {
        if (arr == null) return new String[0];
        List<String> out = new ArrayList<>(arr.length());
        for (int i = 0; i < arr.length(); i++) {
            String v = arr.optString(i, null);
            if (v != null) out.add(v);
        }
        return out.toArray(new String[0]);
    }

    private static Pairing validate(Pairing raw) {
        if (raw == null) return null;
        if (raw.port < 1024 || raw.port > 65535) return null;
        if (!PinnedTls.isValidFingerprint(raw.fingerprint)) return null;
        if (!isValidToken(raw.token)) return null;
        Remote.AddressSet addresses = Remote.filterAddresses(raw.lan, raw.tailscale);
        if (addresses.totalCount() == 0) return null;
        String cleanName = Remote.sanitizeName(raw.name);
        return new Pairing(
            cleanName,
            raw.port,
            addresses.lan,
            addresses.tailscale,
            raw.fingerprint.toLowerCase(Locale.ROOT),
            raw.token.trim()
        );
    }

    private static boolean isValidToken(String token) {
        if (token == null) return false;
        String trimmed = token.trim();
        if (trimmed.isEmpty() || trimmed.length() > 512) return false;
        for (int i = 0; i < trimmed.length(); i++) {
            char c = trimmed.charAt(i);
            if (c <= 0x20 || c >= 0x7f || c == ';' || c == ',') return false;
        }
        return true;
    }

    private static String[] split(String value) {
        return value == null || value.isEmpty() ? new String[0] : value.split(",");
    }
}
