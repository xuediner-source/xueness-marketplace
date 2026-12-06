package com.xueness.remote;

import android.annotation.SuppressLint;
import android.net.http.SslCertificate;
import android.os.Build;
import android.os.Bundle;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.net.InetAddress;
import java.net.Socket;
import java.net.URL;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.security.cert.CertificateException;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;

/**
 * The paired computer is recognised by its certificate alone: the SHA-256 fingerprint the pairing QR code carried.
 * Its certificate is self-signed and names no host, so no certificate authority or host name is consulted, and any
 * other certificate on the same address is refused.
 */
final class PinnedTls {
    private PinnedTls() {}

    static byte[] sha256Digest(byte[] bytes) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(bytes);
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    static String sha256Hex(byte[] bytes) {
        byte[] digest = sha256Digest(bytes);
        StringBuilder out = new StringBuilder(digest.length * 2);
        for (byte b : digest) out.append(String.format(Locale.US, "%02x", b & 0xff));
        return out.toString();
    }

    /** Decode a 64-char hex SHA-256 fingerprint into 32 bytes, or return null if invalid. */
    static byte[] decodeFingerprint(String hex) {
        if (hex == null || hex.length() != 64) return null;
        byte[] out = new byte[32];
        for (int i = 0; i < 32; i++) {
            int hi = Character.digit(hex.charAt(i * 2), 16);
            int lo = Character.digit(hex.charAt(i * 2 + 1), 16);
            if (hi < 0 || lo < 0) return null;
            out[i] = (byte) ((hi << 4) | lo);
        }
        return out;
    }

    static boolean isValidFingerprint(String hex) {
        return decodeFingerprint(hex) != null;
    }

    /** Format a 64-hex fingerprint into readable 4-character groups across two lines. */
    static String formatFingerprint(String hex) {
        if (hex == null || hex.length() != 64) return "";
        String lower = hex.toLowerCase(Locale.ROOT);
        StringBuilder out = new StringBuilder(80);
        for (int i = 0; i < 64; i += 4) {
            if (i == 32) out.append('\n');
            else if (i > 0) out.append(' ');
            out.append(lower, i, i + 4);
        }
        return out.toString();
    }

    /** Extract the 32-byte SHA-256 digest of a WebView SslCertificate, or null on failure. */
    static byte[] certificateDigest(SslCertificate certificate) {
        try {
            if (certificate == null) return null;
            X509Certificate x509 = null;
            if (Build.VERSION.SDK_INT >= 29) x509 = certificate.getX509Certificate();
            if (x509 == null) {
                Bundle state = SslCertificate.saveState(certificate);
                byte[] bytes = state == null ? null : state.getByteArray("x509-certificate");
                if (bytes == null) return null;
                x509 = (X509Certificate) CertificateFactory.getInstance("X.509").generateCertificate(new ByteArrayInputStream(bytes));
            }
            return sha256Digest(x509.getEncoded());
        } catch (Exception e) {
            return null;
        }
    }

    /** Constant-time check comparing a 64-hex pin against a WebView SslCertificate. */
    static boolean matchesCertificate(String expectedHex, SslCertificate certificate) {
        byte[] expected = decodeFingerprint(expectedHex);
        byte[] actual = certificateDigest(certificate);
        return expected != null && actual != null && actual.length == 32 && MessageDigest.isEqual(expected, actual);
    }

    /** An HTTPS connection that only completes with TLSv1.2+ and the exact pinned SHA-256 certificate. */
    static HttpsURLConnection open(String url, String fingerprint) throws Exception {
        if (url == null || !url.startsWith("https://")) throw new IllegalArgumentException("https url required");
        URL parsed = new URL(url);
        if (!"https".equalsIgnoreCase(parsed.getProtocol())) throw new IllegalArgumentException("https url required");
        final byte[] expectedPin = decodeFingerprint(fingerprint);
        if (expectedPin == null) throw new IllegalArgumentException("invalid sha256 fingerprint");

        @SuppressLint("CustomX509TrustManager")
        X509TrustManager pinned = new X509TrustManager() {
            @Override public void checkClientTrusted(X509Certificate[] chain, String authType) throws CertificateException {
                throw new CertificateException("client certificates are not used");
            }
            @Override public void checkServerTrusted(X509Certificate[] chain, String authType) throws CertificateException {
                if (chain == null || chain.length == 0 || chain[0] == null) {
                    throw new CertificateException("missing server certificate");
                }
                byte[] actual = sha256Digest(chain[0].getEncoded());
                if (!MessageDigest.isEqual(expectedPin, actual)) {
                    throw new CertificateException("this is not the paired computer");
                }
            }
            @Override public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
        };
        SSLContext context = SSLContext.getInstance("TLS");
        context.init(null, new TrustManager[] { pinned }, new SecureRandom());
        HttpsURLConnection connection = (HttpsURLConnection) parsed.openConnection();
        connection.setInstanceFollowRedirects(false);
        connection.setSSLSocketFactory(new Tls12PlusSocketFactory(context.getSocketFactory()));
        // The pinned certificate is the identity; the address the phone dialled is not part of it.
        connection.setHostnameVerifier((host, session) -> true);
        return connection;
    }

    /** Socket factory wrapper that restricts enabled protocols strictly to TLSv1.2 and TLSv1.3. */
    private static final class Tls12PlusSocketFactory extends SSLSocketFactory {
        private final SSLSocketFactory delegate;

        Tls12PlusSocketFactory(SSLSocketFactory delegate) { this.delegate = delegate; }

        private static Socket restrict(Socket socket) {
            if (socket instanceof SSLSocket ssl) {
                List<String> allowed = new ArrayList<>(2);
                for (String proto : ssl.getSupportedProtocols()) {
                    if ("TLSv1.3".equals(proto) || "TLSv1.2".equals(proto)) allowed.add(proto);
                }
                if (!allowed.isEmpty()) ssl.setEnabledProtocols(allowed.toArray(new String[0]));
            }
            return socket;
        }

        @Override public String[] getDefaultCipherSuites() { return delegate.getDefaultCipherSuites(); }
        @Override public String[] getSupportedCipherSuites() { return delegate.getSupportedCipherSuites(); }
        @Override public Socket createSocket() throws IOException { return restrict(delegate.createSocket()); }
        @Override public Socket createSocket(Socket s, String host, int port, boolean autoClose) throws IOException { return restrict(delegate.createSocket(s, host, port, autoClose)); }
        @Override public Socket createSocket(String host, int port) throws IOException { return restrict(delegate.createSocket(host, port)); }
        @Override public Socket createSocket(String host, int port, InetAddress localHost, int localPort) throws IOException { return restrict(delegate.createSocket(host, port, localHost, localPort)); }
        @Override public Socket createSocket(InetAddress host, int port) throws IOException { return restrict(delegate.createSocket(host, port)); }
        @Override public Socket createSocket(InetAddress address, int port, InetAddress localAddress, int localPort) throws IOException { return restrict(delegate.createSocket(address, port, localAddress, localPort)); }
    }
}
