package com.xueness.remote;

import android.net.http.SslCertificate;
import android.os.Build;
import android.os.Bundle;

import java.io.ByteArrayInputStream;
import java.net.URL;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.security.cert.CertificateException;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;

import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;

/**
 * The paired computer is recognised by its certificate alone: the SHA-256 fingerprint the pairing QR code carried.
 * Its certificate is self-signed and names no host, so no certificate authority or host name is consulted, and any
 * other certificate on the same address is refused.
 */
final class PinnedTls {
    private PinnedTls() {}

    static String sha256Hex(byte[] bytes) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(bytes);
            StringBuilder out = new StringBuilder(digest.length * 2);
            for (byte b : digest) out.append(String.format("%02x", b & 0xff));
            return out.toString();
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    /** An HTTPS connection that only completes with the pinned certificate. */
    static HttpsURLConnection open(String url, String fingerprint) throws Exception {
        X509TrustManager pinned = new X509TrustManager() {
            @Override public void checkClientTrusted(X509Certificate[] chain, String authType) throws CertificateException {
                throw new CertificateException("client certificates are not used");
            }
            @Override public void checkServerTrusted(X509Certificate[] chain, String authType) throws CertificateException {
                if (chain == null || chain.length == 0 || !fingerprint.equalsIgnoreCase(sha256Hex(chain[0].getEncoded()))) {
                    throw new CertificateException("this is not the paired computer");
                }
            }
            @Override public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
        };
        SSLContext context = SSLContext.getInstance("TLS");
        context.init(null, new TrustManager[] { pinned }, new SecureRandom());
        HttpsURLConnection connection = (HttpsURLConnection) new URL(url).openConnection();
        connection.setSSLSocketFactory(context.getSocketFactory());
        // The pinned certificate is the identity; the address the phone dialled is not part of it.
        connection.setHostnameVerifier((host, session) -> true);
        return connection;
    }

    /** The fingerprint of a certificate the WebView reports (for its own TLS connections). */
    static String fingerprint(SslCertificate certificate) {
        try {
            if (certificate == null) return "";
            X509Certificate x509 = null;
            if (Build.VERSION.SDK_INT >= 29) x509 = certificate.getX509Certificate();
            if (x509 == null) {
                Bundle state = SslCertificate.saveState(certificate);
                byte[] bytes = state == null ? null : state.getByteArray("x509-certificate");
                if (bytes == null) return "";
                x509 = (X509Certificate) CertificateFactory.getInstance("X.509").generateCertificate(new ByteArrayInputStream(bytes));
            }
            return sha256Hex(x509.getEncoded());
        } catch (Exception e) {
            return "";
        }
    }
}
