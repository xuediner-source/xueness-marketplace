package com.xueness.remote;

import android.net.Uri;
import android.util.Base64;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLException;

/** Talking to the paired computer before the page takes over: reading a pairing link, pairing, finding an address. */
final class Remote {
    private Remote() {}

    /** A pairing link from the desktop: xueness-remote://v1?c=CODE&f=FINGERPRINT&p=PORT&n=NAME&l=LAN,...&t=TAILSCALE,... */
    static final class Link {
        String code, fingerprint, name;
        int port;
        String[] lan = new String[0], tailscale = new String[0];
    }

    /** The computer no longer accepts this phone (it was removed there). */
    static final class Revoked extends Exception { Revoked() { super("revoked"); } }

    private static final java.util.regex.Pattern IPV4 = java.util.regex.Pattern.compile("^(\\d{1,3}\\.){3}\\d{1,3}$");

    static Link parse(String text) {
        Uri uri = Uri.parse(text == null ? "" : text.trim());
        if (!"xueness-remote".equals(uri.getScheme()) || !"v1".equals(uri.getHost())) throw new IllegalArgumentException("not a pairing link");
        Link link = new Link();
        link.code = uri.getQueryParameter("c");
        String f = uri.getQueryParameter("f"), p = uri.getQueryParameter("p");
        if (link.code == null || !link.code.matches("^[A-Z2-9]{10}$") || f == null || p == null) throw new IllegalArgumentException("incomplete pairing link");
        byte[] digest = Base64.decode(f, Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP);
        if (digest.length != 32) throw new IllegalArgumentException("bad fingerprint");
        StringBuilder hex = new StringBuilder();
        for (byte b : digest) hex.append(String.format("%02x", b & 0xff));
        link.fingerprint = hex.toString();
        link.port = Integer.parseInt(p);
        if (link.port < 1024 || link.port > 65535) throw new IllegalArgumentException("bad port");
        String n = uri.getQueryParameter("n");
        link.name = n == null || n.isEmpty() ? "电脑" : n;
        link.lan = addresses(uri.getQueryParameter("l"));
        link.tailscale = addresses(uri.getQueryParameter("t"));
        if (link.lan.length + link.tailscale.length == 0) throw new IllegalArgumentException("no address");
        return link;
    }

    private static String[] addresses(String value) {
        if (value == null || value.isEmpty()) return new String[0];
        List<String> out = new ArrayList<>();
        for (String item : value.split(",")) if (IPV4.matcher(item.trim()).matches()) out.add(item.trim());
        return out.toArray(new String[0]);
    }

    private static List<String> candidates(String[] lan, String[] tailscale) {
        List<String> all = new ArrayList<>();
        Collections.addAll(all, lan);
        Collections.addAll(all, tailscale);
        return all;
    }

    private static String read(HttpsURLConnection connection) throws IOException {
        int status = connection.getResponseCode();
        try (InputStream in = status >= 400 ? connection.getErrorStream() : connection.getInputStream()) {
            if (in == null) return "";
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[4096];
            for (int n; (n = in.read(buffer)) > 0 && out.size() < 65536; ) out.write(buffer, 0, n);
            return out.toString("UTF-8");
        }
    }

    /** Pair through the first address that answers; the computer checks the code, this phone checks the certificate. */
    static PairingStore.Pairing pair(Link link, String deviceName) throws Exception {
        Exception last = new IOException("no address answered");
        for (String address : candidates(link.lan, link.tailscale)) {
            try {
                HttpsURLConnection connection = PinnedTls.open("https://" + address + ":" + link.port + "/api/phone-remote/pair", link.fingerprint);
                connection.setConnectTimeout(3000);
                connection.setReadTimeout(10000);
                connection.setRequestMethod("POST");
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/json");
                JSONObject body = new JSONObject().put("code", link.code).put("name", deviceName);
                try (OutputStream out = connection.getOutputStream()) { out.write(body.toString().getBytes(StandardCharsets.UTF_8)); }
                int status = connection.getResponseCode();
                JSONObject reply = new JSONObject(read(connection));
                if (status == 200) return new PairingStore.Pairing(link.name, link.port, link.lan, link.tailscale, link.fingerprint, reply.getString("token"));
                String code = reply.optString("code");
                throw new Exception("invalid_code".equals(code) ? "配对码不对或已过期，请在电脑上重新生成二维码。"
                    : "too_many_devices".equals(code) ? "电脑上配对的手机太多了，请先在电脑上移除一台。"
                    : "phone_paused".equals(code) ? "尝试次数太多，请十分钟后再试。" : reply.optString("error", "电脑拒绝了配对（" + status + "）。"));
            } catch (SSLException e) {
                last = new Exception("这台电脑的证书与二维码不符，已拒绝连接。");
            } catch (IOException e) {
                last = e;
            }
        }
        throw last;
    }

    /** The first origin where the paired computer answers this phone's token; Revoked when it refuses the phone. */
    static String reachable(PairingStore.Pairing pairing) throws Exception {
        for (String address : candidates(pairing.lan, pairing.tailscale)) {
            String origin = "https://" + address + ":" + pairing.port;
            try {
                HttpsURLConnection connection = PinnedTls.open(origin + "/api/health", pairing.fingerprint);
                connection.setConnectTimeout(address.startsWith("100.") ? 4000 : 1500);
                connection.setReadTimeout(5000);
                connection.setRequestProperty("Authorization", "Bearer " + pairing.token);
                int status = connection.getResponseCode();
                String body = read(connection);
                if (status == 200) return origin;
                if (status == 403 && body.contains("phone_not_paired")) throw new Revoked();
            } catch (IOException e) {
                // Try the next address.
            }
        }
        throw new IOException("unreachable");
    }
}
