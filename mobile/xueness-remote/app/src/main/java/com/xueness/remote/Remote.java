package com.xueness.remote;

import android.net.Uri;
import android.util.Base64;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InterruptedIOException;
import java.io.OutputStream;
import java.net.ConnectException;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLException;

/**
 * Talking to the paired computer before the page takes over: validating pairing links,
 * pairing over pinned TLS, and probing reachable LAN/Tailscale origins concurrently.
 */
final class Remote {
    private Remote() {}

    static final int MAX_ADDRESSES = 6;
    static final int MAX_NAME_CODE_POINTS = 60;
    private static final long TAILSCALE_STAGGER_MS = 400L;

    /** A pairing link from the desktop: xueness-remote://v1?c=CODE&f=FINGERPRINT&p=PORT&n=NAME&l=LAN,...&t=TAILSCALE,... */
    static final class Link {
        String code, fingerprint, name;
        int port;
        String[] lan = new String[0], tailscale = new String[0];
    }

    static final class AddressSet {
        final String[] lan, tailscale;
        AddressSet(String[] lan, String[] tailscale) { this.lan = lan; this.tailscale = tailscale; }
        int totalCount() { return lan.length + tailscale.length; }
    }

    /** Cooperative cancellation handle that actively disconnects live sockets/connections. */
    static final class Cancellation {
        private final AtomicBoolean cancelled = new AtomicBoolean(false);
        private final Set<HttpsURLConnection> connections = new HashSet<>();
        private final Set<Socket> sockets = new HashSet<>();
        private final Set<Cancellation> children = new HashSet<>();

        boolean isCancelled() { return cancelled.get(); }

        Cancellation newChild() {
            Cancellation child = new Cancellation();
            boolean already;
            synchronized (this) {
                already = cancelled.get();
                if (!already) children.add(child);
            }
            if (already) child.cancel();
            return child;
        }

        void removeChild(Cancellation child) {
            synchronized (this) { children.remove(child); }
        }

        void register(HttpsURLConnection conn) throws IOException {
            synchronized (this) {
                if (cancelled.get() || Thread.currentThread().isInterrupted()) {
                    conn.disconnect();
                    throw new Cancelled();
                }
                connections.add(conn);
            }
        }

        void unregister(HttpsURLConnection conn) {
            synchronized (this) { connections.remove(conn); }
        }

        void register(Socket socket) throws IOException {
            synchronized (this) {
                if (cancelled.get() || Thread.currentThread().isInterrupted()) {
                    closeQuietly(socket);
                    throw new Cancelled();
                }
                sockets.add(socket);
            }
        }

        void unregister(Socket socket) {
            synchronized (this) { sockets.remove(socket); }
        }

        void cancel() {
            if (!cancelled.compareAndSet(false, true)) return;
            List<HttpsURLConnection> conns;
            List<Socket> socks;
            List<Cancellation> kids;
            synchronized (this) {
                conns = new ArrayList<>(connections);
                socks = new ArrayList<>(sockets);
                kids = new ArrayList<>(children);
                connections.clear();
                sockets.clear();
                children.clear();
            }
            for (Cancellation child : kids) child.cancel();
            for (HttpsURLConnection c : conns) {
                try { c.disconnect(); } catch (Exception ignored) {}
            }
            for (Socket s : socks) closeQuietly(s);
        }

        private static void closeQuietly(Socket socket) {
            try { socket.close(); } catch (Exception ignored) {}
        }
    }

    /** Explicit cooperative cancellation or thread interruption (distinct from SocketTimeoutException). */
    static final class Cancelled extends InterruptedIOException {
        Cancelled() { super("cancelled"); }
    }

    private static boolean isCancelled(Cancellation cancel) {
        return cancel.isCancelled() || Thread.currentThread().isInterrupted();
    }

    /** The computer no longer accepts this phone (403 phone_not_paired). */
    static final class Revoked extends Exception { Revoked() { super("phone_not_paired"); } }

    /** The phone_remote plugin is disabled on the computer (403 plugin_disabled). */
    static final class PluginDisabled extends Exception { PluginDisabled() { super("plugin_disabled"); } }

    /** The computer paused requests from this IP (429 phone_paused). */
    static final class RateLimited extends Exception { RateLimited() { super("phone_paused"); } }

    /** The computer refused the network source (403 phone_source_refused). */
    static final class SourceRefused extends Exception { SourceRefused() { super("phone_source_refused"); } }

    /** The computer presented a certificate whose SHA-256 fingerprint does not match the pin. */
    static final class CertMismatch extends Exception {
        CertMismatch(Throwable cause) { super("cert_mismatch", cause); }
    }

    /** The computer explicitly rejected pairing with a machine-readable error code. */
    static final class PairingFailed extends Exception {
        final String code;
        final int status;
        PairingFailed(String code, int status) {
            super(code == null || code.isEmpty() ? ("http_" + status) : code);
            this.code = code == null ? "" : code;
            this.status = status;
        }
    }

    /** None of the candidate addresses answered. */
    static final class Unreachable extends IOException {
        final String triedSummary;
        Unreachable(String triedSummary, Throwable cause) {
            super("unreachable", cause);
            this.triedSummary = triedSummary;
        }
    }

    // ---- parsing & validation -----------------------------------------------------------------------------------

    static Link parse(String text, String defaultName) {
        Uri uri = Uri.parse(text == null ? "" : text.trim());
        if (!"xueness-remote".equals(uri.getScheme()) || !"v1".equals(uri.getHost())) {
            throw new IllegalArgumentException("not a pairing link");
        }
        Link link = new Link();
        link.code = uri.getQueryParameter("c");
        String f = uri.getQueryParameter("f");
        String p = uri.getQueryParameter("p");
        if (link.code == null || !link.code.matches("^[A-Z2-9]{10}$") || f == null || p == null) {
            throw new IllegalArgumentException("incomplete pairing link");
        }
        byte[] digest = Base64.decode(f, Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP);
        if (digest.length != 32) throw new IllegalArgumentException("bad fingerprint");
        StringBuilder hex = new StringBuilder(64);
        for (byte b : digest) hex.append(String.format(Locale.US, "%02x", b & 0xff));
        link.fingerprint = hex.toString();

        link.port = Integer.parseInt(p);
        if (link.port < 1024 || link.port > 65535) throw new IllegalArgumentException("bad port");

        String cleanedName = sanitizeName(uri.getQueryParameter("n"));
        link.name = cleanedName.isEmpty() ? sanitizeName(defaultName) : cleanedName;

        AddressSet filtered = filterAddresses(splitComma(uri.getQueryParameter("l")), splitComma(uri.getQueryParameter("t")));
        if (filtered.totalCount() == 0) throw new IllegalArgumentException("no allowed address");
        link.lan = filtered.lan;
        link.tailscale = filtered.tailscale;
        return link;
    }

    static AddressSet filterAddresses(String[] rawLan, String[] rawTailscale) {
        LinkedHashSet<String> lanSet = new LinkedHashSet<>();
        if (rawLan != null) {
            for (String item : rawLan) {
                String canonical = canonicalAllowedIp(item);
                if (canonical != null) lanSet.add(canonical);
            }
        }
        LinkedHashSet<String> tsSet = new LinkedHashSet<>();
        if (rawTailscale != null) {
            for (String item : rawTailscale) {
                String canonical = canonicalAllowedIp(item);
                if (canonical != null && !lanSet.contains(canonical)) tsSet.add(canonical);
            }
        }
        List<String> lanList = new ArrayList<>(lanSet);
        List<String> tsList = new ArrayList<>(tsSet);

        int reservedTs = Math.min(tsList.size(), 2);
        int lanLimit = Math.min(lanList.size(), MAX_ADDRESSES - reservedTs);
        int tsLimit = Math.min(tsList.size(), MAX_ADDRESSES - lanLimit);

        return new AddressSet(
            lanList.subList(0, lanLimit).toArray(new String[0]),
            tsList.subList(0, tsLimit).toArray(new String[0])
        );
    }

    /** Parse strict dotted-quad IPv4 with octets 0..255 and no leading zeros. */
    static int[] parseIpv4(String text) {
        if (text == null) return null;
        String trimmed = text.trim();
        if (trimmed.isEmpty() || trimmed.length() > 15) return null;
        String[] parts = trimmed.split("\\.", -1);
        if (parts.length != 4) return null;
        int[] out = new int[4];
        for (int i = 0; i < 4; i++) {
            String part = parts[i];
            if (part.isEmpty() || part.length() > 3) return null;
            if (part.length() > 1 && part.charAt(0) == '0') return null;
            int value = 0;
            for (int j = 0; j < part.length(); j++) {
                char c = part.charAt(j);
                if (c < '0' || c > '9') return null;
                value = value * 10 + (c - '0');
            }
            if (value < 0 || value > 255) return null;
            out[i] = value;
        }
        return out;
    }

    static boolean isRfc1918(int[] oct) {
        return oct != null && oct.length == 4 && (
            oct[0] == 10
                || (oct[0] == 172 && oct[1] >= 16 && oct[1] <= 31)
                || (oct[0] == 192 && oct[1] == 168)
        );
    }

    static boolean isTailscaleCgnat(int[] oct) {
        return oct != null && oct.length == 4 && oct[0] == 100 && oct[1] >= 64 && oct[1] <= 127;
    }

    static boolean isTailscaleAddress(String host) {
        return isTailscaleCgnat(parseIpv4(host));
    }

    static boolean isTailscaleOrigin(String origin) {
        if (origin == null) return false;
        Uri uri = Uri.parse(origin);
        return isTailscaleAddress(uri.getHost());
    }

    private static String canonicalAllowedIp(String raw) {
        int[] oct = parseIpv4(raw);
        if (oct == null || (!isRfc1918(oct) && !isTailscaleCgnat(oct))) return null;
        return oct[0] + "." + oct[1] + "." + oct[2] + "." + oct[3];
    }

    /** Strip control and Unicode bidi override chars, collapse whitespace, and cap by code points. */
    static String sanitizeName(String value) {
        if (value == null || value.isEmpty()) return "";
        StringBuilder sb = new StringBuilder(Math.min(value.length(), MAX_NAME_CODE_POINTS * 2));
        int count = 0;
        boolean lastWasSpace = true;
        for (int i = 0; i < value.length() && count < MAX_NAME_CODE_POINTS; ) {
            int cp = value.codePointAt(i);
            i += Character.charCount(cp);
            if (isForbiddenChar(cp)) continue;
            if (Character.isWhitespace(cp)) {
                if (!lastWasSpace) {
                    sb.append(' ');
                    count++;
                    lastWasSpace = true;
                }
                continue;
            }
            sb.appendCodePoint(cp);
            count++;
            lastWasSpace = false;
        }
        return sb.toString().trim();
    }

    private static boolean isForbiddenChar(int cp) {
        if (cp <= 0x1F || (cp >= 0x7F && cp <= 0x9F)) return true;
        if (cp == 0x061C || cp == 0x200E || cp == 0x200F || cp == 0x2028 || cp == 0x2029) return true;
        if (cp >= 0x202A && cp <= 0x202E) return true;
        if (cp >= 0x2066 && cp <= 0x2069) return true;
        return false;
    }

    private static String[] splitComma(String value) {
        if (value == null || value.isEmpty()) return new String[0];
        return value.split(",");
    }

    static List<String> candidates(String[] lan, String[] tailscale) {
        List<String> all = new ArrayList<>();
        if (lan != null) Collections.addAll(all, lan);
        if (tailscale != null) Collections.addAll(all, tailscale);
        return all;
    }

    static String formatTried(List<String> addresses, int port) {
        if (addresses.isEmpty()) return ":" + port;
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < addresses.size(); i++) {
            if (i > 0) sb.append(", ");
            sb.append(addresses.get(i)).append(':').append(port);
        }
        return sb.toString();
    }

    // ---- HTTP helpers -------------------------------------------------------------------------------------------

    private static String readBody(HttpsURLConnection connection) throws IOException {
        int status = connection.getResponseCode();
        try (InputStream in = status >= 400 ? connection.getErrorStream() : connection.getInputStream()) {
            if (in == null) return "";
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[4096];
            for (int n; (n = in.read(buffer)) > 0 && out.size() < 65536; ) out.write(buffer, 0, n);
            return out.toString("UTF-8");
        }
    }

    static String parseErrorCode(String body) {
        if (body == null || body.isEmpty()) return "";
        try {
            JSONObject obj = new JSONObject(body);
            String code = obj.optString("code", "");
            if (code.isEmpty()) code = obj.optString("error_code", "");
            return code.trim().toLowerCase(Locale.ROOT);
        } catch (JSONException e) {
            return "";
        }
    }

    // ---- pairing ------------------------------------------------------------------------------------------------

    /**
     * Pair through the first reachable address. Uses a fast concurrent TCP pre-check (LAN first,
     * Tailscale staggered 400ms) so unreachable virtual LAN adapters never stall pairing, while only
     * executing POST /api/phone-remote/pair sequentially so the one-time code is never spent twice.
     */
    static PairingStore.Pairing pair(Link link, String deviceName, Cancellation cancellation) throws Exception {
        Cancellation cancel = cancellation != null ? cancellation : new Cancellation();
        List<String> ordered = orderCandidatesByTcp(link.lan, link.tailscale, link.port, cancel);
        String cleanDeviceName = sanitizeName(deviceName);
        if (cleanDeviceName.isEmpty()) cleanDeviceName = "Android";

        Exception lastIo = null;
        CertMismatch certMismatch = null;
        for (String address : ordered) {
            if (isCancelled(cancel)) throw new Cancelled();
            HttpsURLConnection connection = null;
            try {
                connection = PinnedTls.open("https://" + address + ":" + link.port + "/api/phone-remote/pair", link.fingerprint);
                cancel.register(connection);
                connection.setConnectTimeout(isTailscaleAddress(address) ? 4000 : 3000);
                connection.setReadTimeout(10000);
                connection.setRequestMethod("POST");
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/json");
                JSONObject body = new JSONObject().put("code", link.code).put("name", cleanDeviceName);
                try (OutputStream out = connection.getOutputStream()) {
                    out.write(body.toString().getBytes(StandardCharsets.UTF_8));
                }
                int status = connection.getResponseCode();
                String replyText = readBody(connection);
                if (status == 200) {
                    JSONObject reply = new JSONObject(replyText);
                    String token = reply.optString("token", "").trim();
                    if (token.isEmpty()) {
                        lastIo = new IOException("missing token in pair reply");
                        continue;
                    }
                    return new PairingStore.Pairing(link.name, link.port, link.lan, link.tailscale, link.fingerprint, token);
                }
                String code = parseErrorCode(replyText);
                if (status == 429 || "phone_paused".equals(code)) throw new RateLimited();
                if ("plugin_disabled".equals(code)) throw new PluginDisabled();
                if ("phone_source_refused".equals(code)) throw new SourceRefused();
                if ("invalid_code".equals(code) || "phone_code_invalid".equals(code)) {
                    throw new PairingFailed("phone_code_invalid", status);
                }
                if ("too_many_devices".equals(code)) {
                    throw new PairingFailed("too_many_devices", status);
                }
                throw new PairingFailed(code, status);
            } catch (Cancelled e) {
                throw e;
            } catch (SSLException e) {
                if (isCancelled(cancel)) throw new Cancelled();
                certMismatch = new CertMismatch(e);
            } catch (JSONException | IOException e) {
                if (isCancelled(cancel)) throw new Cancelled();
                lastIo = e;
            } finally {
                if (connection != null) {
                    cancel.unregister(connection);
                    connection.disconnect();
                }
            }
        }
        if (isCancelled(cancel)) throw new Cancelled();
        if (certMismatch != null) throw certMismatch;
        throw new Unreachable(formatTried(ordered, link.port), lastIo);
    }

    /** Probe TCP reachability concurrently so pairing picks a live address first without sending HTTP. */
    private static List<String> orderCandidatesByTcp(String[] lan, String[] tailscale, int port, Cancellation parentCancel) throws IOException {
        List<String> all = candidates(lan, tailscale);
        if (isCancelled(parentCancel)) throw new Cancelled();
        if (all.size() <= 1) return all;

        Cancellation localCancel = parentCancel.newChild();
        ExecutorService pool = Executors.newFixedThreadPool(all.size());
        CountDownLatch lanDone = new CountDownLatch(lan.length);
        LinkedBlockingQueue<TcpProbe> results = new LinkedBlockingQueue<>();

        try {
            for (String addr : lan) {
                pool.execute(() -> {
                    try {
                        results.offer(probeTcp(addr, port, 1500, localCancel));
                    } finally {
                        lanDone.countDown();
                    }
                });
            }
            for (String addr : tailscale) {
                pool.execute(() -> {
                    try {
                        if (lan.length > 0) lanDone.await(TAILSCALE_STAGGER_MS, TimeUnit.MILLISECONDS);
                    } catch (InterruptedException e) {
                        results.offer(TcpProbe.fail(addr, new Cancelled()));
                        return;
                    }
                    if (isCancelled(localCancel)) {
                        results.offer(TcpProbe.fail(addr, new Cancelled()));
                        return;
                    }
                    results.offer(probeTcp(addr, port, 3500, localCancel));
                });
            }

            String winner = null;
            Throwable bestCause = null;
            for (int i = 0; i < all.size(); i++) {
                TcpProbe probe;
                try {
                    probe = results.take();
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    throw new Cancelled();
                }
                if (isCancelled(parentCancel)) throw new Cancelled();
                if (probe.ok) {
                    winner = probe.address;
                    localCancel.cancel();
                    while (lanDone.getCount() > 0) lanDone.countDown();
                    break;
                }
                bestCause = pickMoreInformativeCause(bestCause, probe.error);
            }

            if (isCancelled(parentCancel)) throw new Cancelled();
            if (winner == null) {
                throw new Unreachable(formatTried(all, port), bestCause);
            }
            List<String> ordered = new ArrayList<>(all.size());
            ordered.add(winner);
            for (String addr : all) if (!addr.equals(winner)) ordered.add(addr);
            return ordered;
        } finally {
            localCancel.cancel();
            parentCancel.removeChild(localCancel);
            pool.shutdownNow();
        }
    }

    private static TcpProbe probeTcp(String address, int port, int timeoutMs, Cancellation cancel) {
        if (isCancelled(cancel)) return TcpProbe.fail(address, new Cancelled());
        Socket socket = null;
        try {
            socket = new Socket();
            cancel.register(socket);
            socket.connect(new InetSocketAddress(address, port), timeoutMs);
            return TcpProbe.ok(address);
        } catch (Exception e) {
            return TcpProbe.fail(address, isCancelled(cancel) ? new Cancelled() : e);
        } finally {
            if (socket != null) {
                cancel.unregister(socket);
                try { socket.close(); } catch (Exception ignored) {}
            }
        }
    }

    private static final class TcpProbe {
        final String address;
        final boolean ok;
        final Throwable error;
        private TcpProbe(String address, boolean ok, Throwable error) {
            this.address = address; this.ok = ok; this.error = error;
        }
        static TcpProbe ok(String address) { return new TcpProbe(address, true, null); }
        static TcpProbe fail(String address, Throwable error) { return new TcpProbe(address, false, error); }
    }

    // ---- health probing & failover ------------------------------------------------------------------------------

    /** Check a single known origin directly (fast path for onResume and post-403 verification). */
    static String checkOrigin(String origin, PairingStore.Pairing pairing, Cancellation cancellation) throws Exception {
        Cancellation cancel = cancellation != null ? cancellation : new Cancellation();
        if (isCancelled(cancel)) throw new Cancelled();
        HttpsURLConnection connection = null;
        try {
            connection = PinnedTls.open(origin + "/api/health", pairing.fingerprint);
            cancel.register(connection);
            connection.setConnectTimeout(isTailscaleOrigin(origin) ? 4000 : 1500);
            connection.setReadTimeout(5000);
            connection.setRequestProperty("Authorization", "Bearer " + pairing.token);
            int status = connection.getResponseCode();
            String body = readBody(connection);
            if (status == 200) return origin;
            if (status == 429) throw new RateLimited();
            if (status == 403) {
                String code = parseErrorCode(body);
                if ("phone_not_paired".equals(code)) throw new Revoked();
                if ("plugin_disabled".equals(code)) throw new PluginDisabled();
                if ("phone_source_refused".equals(code)) throw new SourceRefused();
                if (body.contains("phone_not_paired")) throw new Revoked();
            }
            throw new IOException("health check status " + status);
        } catch (Cancelled e) {
            throw e;
        } catch (SSLException e) {
            if (isCancelled(cancel)) throw new Cancelled();
            throw new CertMismatch(e);
        } catch (IOException e) {
            if (isCancelled(cancel)) throw new Cancelled();
            throw e;
        } finally {
            if (connection != null) {
                cancel.unregister(connection);
                connection.disconnect();
            }
        }
    }

    /**
     * Probe LAN addresses concurrently with ~400ms staggered Tailscale fallback.
     * Distinguishes Revoked, PluginDisabled, RateLimited, SourceRefused, CertMismatch, and Unreachable.
     */
    static String reachable(PairingStore.Pairing pairing, Cancellation cancellation) throws Exception {
        Cancellation parentCancel = cancellation != null ? cancellation : new Cancellation();
        List<String> all = candidates(pairing.lan, pairing.tailscale);
        if (all.isEmpty()) throw new Unreachable(":" + pairing.port, new IOException("no addresses"));
        if (isCancelled(parentCancel)) throw new Cancelled();

        Cancellation localCancel = parentCancel.newChild();
        ExecutorService pool = Executors.newFixedThreadPool(all.size());
        CountDownLatch lanDone = new CountDownLatch(pairing.lan.length);
        LinkedBlockingQueue<HealthProbe> queue = new LinkedBlockingQueue<>();

        try {
            for (String addr : pairing.lan) {
                pool.execute(() -> {
                    try {
                        queue.offer(probeHealth(addr, pairing, localCancel));
                    } finally {
                        lanDone.countDown();
                    }
                });
            }
            for (String addr : pairing.tailscale) {
                pool.execute(() -> {
                    try {
                        if (pairing.lan.length > 0) lanDone.await(TAILSCALE_STAGGER_MS, TimeUnit.MILLISECONDS);
                    } catch (InterruptedException e) {
                        queue.offer(HealthProbe.network(new Cancelled()));
                        return;
                    }
                    if (isCancelled(localCancel)) {
                        queue.offer(HealthProbe.network(new Cancelled()));
                        return;
                    }
                    queue.offer(probeHealth(addr, pairing, localCancel));
                });
            }

            CertMismatch certMismatch = null;
            Throwable bestCause = null;
            for (int i = 0; i < all.size(); i++) {
                HealthProbe probe;
                try {
                    probe = queue.take();
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    throw new Cancelled();
                }
                if (isCancelled(parentCancel)) throw new Cancelled();
                if (probe.origin != null) {
                    localCancel.cancel();
                    while (lanDone.getCount() > 0) lanDone.countDown();
                    return probe.origin;
                }
                if (probe.authoritative != null) {
                    localCancel.cancel();
                    while (lanDone.getCount() > 0) lanDone.countDown();
                    throw probe.authoritative;
                }
                if (probe.certMismatch != null) {
                    certMismatch = probe.certMismatch;
                } else {
                    bestCause = pickMoreInformativeCause(bestCause, probe.networkError);
                }
            }

            if (isCancelled(parentCancel)) throw new Cancelled();
            if (certMismatch != null) throw certMismatch;
            throw new Unreachable(formatTried(all, pairing.port), bestCause);
        } finally {
            localCancel.cancel();
            parentCancel.removeChild(localCancel);
            pool.shutdownNow();
        }
    }

    private static HealthProbe probeHealth(String address, PairingStore.Pairing pairing, Cancellation cancel) {
        if (isCancelled(cancel)) return HealthProbe.network(new Cancelled());
        String origin = "https://" + address + ":" + pairing.port;
        try {
            return HealthProbe.ok(checkOrigin(origin, pairing, cancel));
        } catch (Revoked | PluginDisabled | RateLimited | SourceRefused e) {
            return HealthProbe.authoritative(e);
        } catch (CertMismatch e) {
            return HealthProbe.certMismatch(e);
        } catch (Exception e) {
            return HealthProbe.network(isCancelled(cancel) ? new Cancelled() : e);
        }
    }

    private static Throwable pickMoreInformativeCause(Throwable current, Throwable candidate) {
        if (candidate == null || candidate instanceof Cancelled) {
            return current;
        }
        if (current == null) return candidate;
        if (candidate instanceof ConnectException) return candidate;
        if (current instanceof ConnectException) return current;
        if (candidate instanceof SocketTimeoutException) return candidate;
        return current;
    }

    private static final class HealthProbe {
        final String origin;
        final Exception authoritative;
        final CertMismatch certMismatch;
        final Throwable networkError;

        private HealthProbe(String origin, Exception authoritative, CertMismatch certMismatch, Throwable networkError) {
            this.origin = origin;
            this.authoritative = authoritative;
            this.certMismatch = certMismatch;
            this.networkError = networkError;
        }
        static HealthProbe ok(String origin) { return new HealthProbe(origin, null, null, null); }
        static HealthProbe authoritative(Exception e) { return new HealthProbe(null, e, null, null); }
        static HealthProbe certMismatch(CertMismatch e) { return new HealthProbe(null, null, e, null); }
        static HealthProbe network(Throwable e) { return new HealthProbe(null, null, null, e); }
    }
}
