package com.xueness.remote;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import android.net.Uri;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;

/**
 * In-app updater for Xueness Remote Android releases published to {@code xuediner-source/xueness-marketplace}.
 *
 * <p>Release convention: tag {@code xueness-remote-vMAJOR.MINOR.PATCH} carrying a signed {@code xueness.apk}
 * (plus optional {@code SHA256SUMS.txt}; GitHub's native {@code asset.digest} is also verified). Every redirect hop
 * is restricted to official GitHub HTTPS hosts, downloads are capped and verified against SHA-256, and the APK's
 * package name, version, and signing certificate are checked before handing it to Android's package installer.
 */
final class AppUpdater {
    static final String REPO_OWNER = "xuediner-source";
    static final String REPO_NAME = "xueness-marketplace";
    static final String RELEASES_API = "https://api.github.com/repos/" + REPO_OWNER + "/" + REPO_NAME + "/releases?per_page=20";
    static final long AUTO_CHECK_INTERVAL_MS = 6L * 60L * 60L * 1000L;

    private static final String PREFS = "xueness_remote_updater";
    private static final String KEY_LAST_CHECK_MS = "last_check_ms";
    private static final String KEY_SKIPPED_VERSION = "skipped_version";

    private static final int CONNECT_TIMEOUT_MS = 10000;
    private static final int READ_TIMEOUT_MS = 20000;
    private static final int MAX_REDIRECTS = 5;
    private static final int MAX_METADATA_BYTES = 1024 * 1024;
    private static final int MAX_CHECKSUM_BYTES = 64 * 1024;
    private static final long MAX_APK_BYTES = 50L * 1024L * 1024L;
    private static final int MAX_NOTES_CHARS = 800;

    private static final Pattern RELEASE_TAG = Pattern.compile("^xueness-remote-v((?:0|[1-9]\\d*)\\.(?:0|[1-9]\\d*)\\.(?:0|[1-9]\\d*))$");
    private static final Pattern SEMVER = Pattern.compile("^v?(0|[1-9]\\d*)\\.(0|[1-9]\\d*)\\.(0|[1-9]\\d*)$");
    private static final Pattern SHA256_HEX = Pattern.compile("^[0-9a-f]{64}$");
    private static final Pattern CHECKSUM_LINE = Pattern.compile("^([0-9a-fA-F]{64})\\s+\\*?(.+?)\\s*$");

    private static final Set<String> ALLOWED_HOSTS = Collections.unmodifiableSet(new HashSet<>(Arrays.asList(
        "api.github.com",
        "github.com",
        "release-assets.githubusercontent.com",
        "objects.githubusercontent.com",
        "raw.githubusercontent.com"
    )));

    private AppUpdater() {}

    static final class ReleaseInfo {
        final String version;
        final String tag;
        final String notes;
        final String assetName;
        final String downloadUrl;
        final String sha256;
        final long bytes;

        ReleaseInfo(String version, String tag, String notes, String assetName, String downloadUrl, String sha256, long bytes) {
            this.version = version;
            this.tag = tag;
            this.notes = notes;
            this.assetName = assetName;
            this.downloadUrl = downloadUrl;
            this.sha256 = sha256;
            this.bytes = bytes;
        }
    }

    static final class UpdateException extends IOException {
        final String reason;

        UpdateException(String reason, String message) {
            super(message);
            this.reason = reason;
        }
    }

    interface ProgressListener {
        void onProgress(long downloadedBytes, long totalBytes);
    }

    // ---- version & preferences helpers --------------------------------------------------------------------------

    static String currentVersionName(Context context) {
        try {
            PackageInfo info = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
            String v = info.versionName;
            return v == null || v.trim().isEmpty() ? "1.0.0" : v.trim();
        } catch (Exception e) {
            return "1.0.0";
        }
    }

    static long currentVersionCode(Context context) {
        try {
            PackageInfo info = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
            return versionCodeOf(info);
        } catch (Exception e) {
            return 1L;
        }
    }

    @SuppressWarnings("deprecation")
    private static long versionCodeOf(PackageInfo info) {
        if (info == null) return 0L;
        return Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode;
    }

    static boolean shouldAutoCheck(Context context, long nowMs) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        long last = prefs.getLong(KEY_LAST_CHECK_MS, 0L);
        return last <= 0L || (nowMs - last) >= AUTO_CHECK_INTERVAL_MS;
    }

    static void markChecked(Context context, long nowMs) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit()
            .putLong(KEY_LAST_CHECK_MS, nowMs)
            .apply();
    }

    static boolean isVersionSkipped(Context context, String version) {
        if (version == null || version.isEmpty()) return false;
        String skipped = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_SKIPPED_VERSION, null);
        return version.equals(skipped);
    }

    static void skipVersion(Context context, String version) {
        if (version == null || version.isEmpty()) return;
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_SKIPPED_VERSION, version)
            .apply();
    }

    static void clearSkippedVersion(Context context) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit()
            .remove(KEY_SKIPPED_VERSION)
            .apply();
    }

    static int[] parseSemver(String raw) {
        if (raw == null) return null;
        Matcher m = SEMVER.matcher(raw.trim());
        if (!m.matches()) return null;
        try {
            return new int[] {
                Integer.parseInt(m.group(1)),
                Integer.parseInt(m.group(2)),
                Integer.parseInt(m.group(3))
            };
        } catch (NumberFormatException e) {
            return null;
        }
    }

    static int compareSemver(String left, String right) {
        int[] a = parseSemver(left);
        int[] b = parseSemver(right);
        if (a == null || b == null) return 0;
        for (int i = 0; i < 3; i++) {
            if (a[i] != b[i]) return Integer.compare(a[i], b[i]);
        }
        return 0;
    }

    // ---- checking latest release --------------------------------------------------------------------------------

    /**
     * Fetch GitHub Releases for {@code xueness-marketplace} and return the newest stable {@code xueness-remote-v*}
     * release strictly newer than {@code installedVersion}, or {@code null} when already up to date.
     */
    static ReleaseInfo checkLatest(String installedVersion, Remote.Cancellation cancel) throws Exception {
        byte[] body = fetchBytes(RELEASES_API, "application/vnd.github+json", MAX_METADATA_BYTES, installedVersion, cancel);
        JSONArray releases = new JSONArray(new String(body, StandardCharsets.UTF_8));
        return selectUpdate(releases, installedVersion, cancel);
    }

    static ReleaseInfo selectUpdate(JSONArray releases, String installedVersion, Remote.Cancellation cancel) throws Exception {
        JSONObject bestRelease = null;
        String bestVersion = null;
        for (int i = 0; i < releases.length(); i++) {
            JSONObject rel = releases.optJSONObject(i);
            if (rel == null) continue;
            if (rel.optBoolean("draft", false) || rel.optBoolean("prerelease", false)) continue;
            String tag = rel.optString("tag_name", "").trim();
            Matcher m = RELEASE_TAG.matcher(tag);
            if (!m.matches()) continue;
            String ver = m.group(1);
            if (compareSemver(ver, installedVersion) <= 0) continue;
            if (bestVersion == null || compareSemver(ver, bestVersion) > 0) {
                bestVersion = ver;
                bestRelease = rel;
            }
        }
        if (bestRelease == null || bestVersion == null) return null;

        JSONArray assets = bestRelease.optJSONArray("assets");
        if (assets == null || assets.length() == 0) {
            throw new UpdateException("no_asset", "release has no APK asset");
        }

        JSONObject apkAsset = pickApkAsset(assets);
        if (apkAsset == null) {
            throw new UpdateException("no_asset", "release has no signed APK asset");
        }

        String assetName = apkAsset.optString("name", "").trim();
        String downloadUrl = apkAsset.optString("browser_download_url", "").trim();
        long size = apkAsset.optLong("size", -1L);
        if (downloadUrl.isEmpty() || !isAllowedHttpsUrl(downloadUrl)) {
            throw new UpdateException("untrusted_url", "download URL is not an allowed GitHub HTTPS host");
        }
        if (size <= 0L || size > MAX_APK_BYTES) {
            throw new UpdateException("invalid_size", "APK size out of bounds");
        }

        String apiDigest = extractAssetDigest(apkAsset);
        String checksumsDigest = fetchChecksumFromAssets(assets, assetName, installedVersion, cancel);
        if (apiDigest != null && checksumsDigest != null && !apiDigest.equals(checksumsDigest)) {
            throw new UpdateException("checksum_mismatch", "release digest disagrees with SHA256SUMS");
        }
        String sha256 = apiDigest != null ? apiDigest : checksumsDigest;
        if (sha256 == null) {
            throw new UpdateException("missing_checksum", "release APK has no SHA-256 digest");
        }

        String tag = bestRelease.optString("tag_name", "").trim();
        String notes = sanitizeNotes(bestRelease.optString("body", ""));
        return new ReleaseInfo(bestVersion, tag, notes, assetName, downloadUrl, sha256, size);
    }

    private static JSONObject pickApkAsset(JSONArray assets) {
        JSONObject preferred = null;
        int bestRank = Integer.MAX_VALUE;
        for (int i = 0; i < assets.length(); i++) {
            JSONObject a = assets.optJSONObject(i);
            if (a == null) continue;
            String name = a.optString("name", "").trim();
            String lower = name.toLowerCase(Locale.ROOT);
            if (!lower.endsWith(".apk")) continue;
            if (lower.contains("debug") || lower.contains("unsigned")) continue;
            int rank;
            if ("xueness.apk".equals(lower)) rank = 0;
            else if (lower.startsWith("xueness-remote") || lower.startsWith("xueness-")) rank = 1;
            else if ("app-release.apk".equals(lower)) rank = 2;
            else rank = 3;
            if (rank < bestRank) {
                bestRank = rank;
                preferred = a;
            }
        }
        return preferred;
    }

    private static String extractAssetDigest(JSONObject asset) {
        String digest = asset.optString("digest", "").trim().toLowerCase(Locale.ROOT);
        if (digest.startsWith("sha256:")) {
            String hex = digest.substring("sha256:".length()).trim();
            if (SHA256_HEX.matcher(hex).matches()) return hex;
        }
        return null;
    }

    private static String fetchChecksumFromAssets(
        JSONArray assets,
        String apkName,
        String installedVersion,
        Remote.Cancellation cancel
    ) throws Exception {
        String checksumUrl = null;
        for (int i = 0; i < assets.length(); i++) {
            JSONObject a = assets.optJSONObject(i);
            if (a == null) continue;
            String name = a.optString("name", "").trim();
            String lower = name.toLowerCase(Locale.ROOT);
            if ("sha256sums.txt".equals(lower)
                || "sha256sums".equals(lower)
                || (apkName.toLowerCase(Locale.ROOT) + ".sha256").equals(lower)) {
                String url = a.optString("browser_download_url", "").trim();
                if (isAllowedHttpsUrl(url)) {
                    checksumUrl = url;
                    break;
                }
            }
        }
        if (checksumUrl == null) return null;
        byte[] raw = fetchBytes(checksumUrl, "text/plain", MAX_CHECKSUM_BYTES, installedVersion, cancel);
        return parseChecksumForAsset(new String(raw, StandardCharsets.UTF_8), apkName);
    }

    static String parseChecksumForAsset(String text, String apkName) {
        if (text == null || apkName == null) return null;
        String[] lines = text.split("\\r?\\n");
        for (String line : lines) {
            String trimmed = line.trim();
            if (trimmed.isEmpty() || trimmed.startsWith("#")) continue;
            Matcher m = CHECKSUM_LINE.matcher(trimmed);
            if (m.matches()) {
                String hash = m.group(1).toLowerCase(Locale.ROOT);
                String name = m.group(2).trim();
                int slash = Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\'));
                String base = slash >= 0 ? name.substring(slash + 1) : name;
                if (apkName.equalsIgnoreCase(base)) return hash;
            } else if (lines.length == 1 && SHA256_HEX.matcher(trimmed.toLowerCase(Locale.ROOT)).matches()) {
                return trimmed.toLowerCase(Locale.ROOT);
            }
        }
        return null;
    }

    private static String sanitizeNotes(String raw) {
        if (raw == null) return "";
        StringBuilder out = new StringBuilder();
        for (int i = 0; i < raw.length(); ) {
            int cp = raw.codePointAt(i);
            i += Character.charCount(cp);
            if (cp == '\r') continue;
            if (cp == '\n' || cp == '\t') {
                out.append((char) cp);
                continue;
            }
            if (cp < 0x20 || cp == 0x7F || (cp >= 0x80 && cp <= 0x9F)) continue;
            if ((cp >= 0x202A && cp <= 0x202E) || (cp >= 0x2066 && cp <= 0x2069)
                || cp == 0x200E || cp == 0x200F || cp == 0x061C) continue;
            out.appendCodePoint(cp);
            if (out.length() >= MAX_NOTES_CHARS) {
                out.append('…');
                break;
            }
        }
        return out.toString().trim();
    }

    // ---- download & APK verification ----------------------------------------------------------------------------

    /**
     * Download the release APK into {@code cacheDir/updates/xueness-<version>.apk}, verify SHA-256, package name,
     * version, and signing certificate against the currently installed app, and return its read-only ContentProvider URI.
     */
    static Uri downloadAndVerify(
        Context context,
        ReleaseInfo info,
        Remote.Cancellation cancel,
        ProgressListener listener
    ) throws Exception {
        if (info == null || !isAllowedHttpsUrl(info.downloadUrl)) {
            throw new UpdateException("untrusted_url", "untrusted download URL");
        }
        if (info.sha256 == null || !SHA256_HEX.matcher(info.sha256).matches()) {
            throw new UpdateException("missing_checksum", "invalid expected SHA-256");
        }

        String fileName = "xueness-" + info.version + ".apk";
        File target = UpdateProvider.fileForName(context, fileName, true);
        UpdateProvider.cleanupUpdates(context, fileName);

        // Reuse an already-downloaded verified APK for the same version if intact.
        if (target.isFile() && target.length() > 0 && target.length() <= MAX_APK_BYTES) {
            if (verifyFileDigest(target, info.sha256)) {
                verifyApkPackage(context, target, info.version);
                if (listener != null) listener.onProgress(target.length(), target.length());
                return UpdateProvider.uriFor(fileName);
            }
            target.delete();
        }

        File part = new File(target.getParentFile(), fileName + ".part");
        if (part.exists()) part.delete();

        String installedVersion = currentVersionName(context);
        HttpsURLConnection connection = null;
        try {
            connection = openFollowingAllowedRedirects(info.downloadUrl, "application/octet-stream", installedVersion, cancel);
            int code = connection.getResponseCode();
            if (code != 200) {
                throw new UpdateException("http_error", "HTTP " + code);
            }
            long declaredLength = connection.getContentLengthLong();
            long expectedTotal = declaredLength > 0 ? declaredLength : info.bytes;
            if (declaredLength > MAX_APK_BYTES) {
                throw new UpdateException("invalid_size", "APK exceeds maximum allowed size");
            }

            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            long downloaded = 0L;
            byte[] buf = new byte[16384];
            try (InputStream in = connection.getInputStream(); FileOutputStream out = new FileOutputStream(part)) {
                int n;
                while ((n = in.read(buf)) >= 0) {
                    if (cancel != null && (cancel.isCancelled() || Thread.currentThread().isInterrupted())) {
                        throw new Remote.Cancelled();
                    }
                    downloaded += n;
                    if (downloaded > MAX_APK_BYTES) {
                        throw new UpdateException("invalid_size", "APK exceeded maximum allowed size during download");
                    }
                    digest.update(buf, 0, n);
                    out.write(buf, 0, n);
                    if (listener != null) listener.onProgress(downloaded, expectedTotal);
                }
                out.getFD().sync();
            }

            if (downloaded <= 0L) {
                throw new UpdateException("empty_download", "empty APK download");
            }
            byte[] actualHash = digest.digest();
            byte[] expectedHash = decodeHex(info.sha256);
            if (expectedHash == null || !MessageDigest.isEqual(actualHash, expectedHash)) {
                throw new UpdateException("checksum_mismatch", "downloaded APK SHA-256 mismatch");
            }

            verifyApkPackage(context, part, info.version);

            if (target.exists() && !target.delete()) {
                throw new IOException("failed to replace existing update file");
            }
            if (!part.renameTo(target)) {
                throw new IOException("failed to finalize update APK");
            }
            return UpdateProvider.uriFor(fileName);
        } catch (Exception e) {
            if (part.exists()) part.delete();
            if (cancel != null && cancel.isCancelled()) throw new Remote.Cancelled();
            throw e;
        } finally {
            if (connection != null) {
                if (cancel != null) cancel.unregister(connection);
                connection.disconnect();
            }
        }
    }

    private static boolean verifyFileDigest(File file, String expectedHex) {
        byte[] expected = decodeHex(expectedHex);
        if (expected == null) return false;
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] buf = new byte[16384];
            try (InputStream in = new java.io.FileInputStream(file)) {
                int n;
                while ((n = in.read(buf)) >= 0) digest.update(buf, 0, n);
            }
            return MessageDigest.isEqual(digest.digest(), expected);
        } catch (Exception e) {
            return false;
        }
    }

    private static void verifyApkPackage(Context context, File apkFile, String expectedVersion) throws UpdateException {
        PackageManager pm = context.getPackageManager();
        PackageInfo archive = getArchiveInfoWithSignatures(pm, apkFile.getAbsolutePath());
        if (archive == null) {
            throw new UpdateException("invalid_apk", "cannot parse downloaded APK");
        }
        String myPackage = context.getPackageName();
        if (!myPackage.equals(archive.packageName)) {
            throw new UpdateException("package_mismatch", "APK package name mismatch");
        }
        long installedCode = currentVersionCode(context);
        long archiveCode = versionCodeOf(archive);
        String installedVersion = currentVersionName(context);
        String archiveVersion = archive.versionName == null ? "" : archive.versionName.trim();
        if (archiveCode < installedCode) {
            throw new UpdateException("downgrade", "APK versionCode is older than installed");
        }
        if (compareSemver(archiveVersion, installedVersion) <= 0 && archiveCode <= installedCode) {
            throw new UpdateException("downgrade", "APK version is not newer than installed");
        }
        if (expectedVersion != null && !archiveVersion.isEmpty() && compareSemver(archiveVersion, expectedVersion) < 0) {
            throw new UpdateException("version_mismatch", "APK version is older than release tag");
        }

        Set<String> installedSigners = readSignerDigests(getInstalledInfoWithSignatures(pm, myPackage));
        Set<String> archiveSigners = readSignerDigests(archive);
        if (installedSigners.isEmpty() || archiveSigners.isEmpty() || !installedSigners.equals(archiveSigners)) {
            throw new UpdateException("signature_mismatch", "APK signing certificate does not match installed app");
        }
    }

    @SuppressWarnings("deprecation")
    private static PackageInfo getArchiveInfoWithSignatures(PackageManager pm, String path) {
        int flags = Build.VERSION.SDK_INT >= 28
            ? PackageManager.GET_SIGNING_CERTIFICATES
            : PackageManager.GET_SIGNATURES;
        return pm.getPackageArchiveInfo(path, flags);
    }

    @SuppressWarnings("deprecation")
    private static PackageInfo getInstalledInfoWithSignatures(PackageManager pm, String packageName) {
        try {
            int flags = Build.VERSION.SDK_INT >= 28
                ? PackageManager.GET_SIGNING_CERTIFICATES
                : PackageManager.GET_SIGNATURES;
            return pm.getPackageInfo(packageName, flags);
        } catch (Exception e) {
            return null;
        }
    }

    @SuppressWarnings("deprecation")
    private static Set<String> readSignerDigests(PackageInfo info) {
        Set<String> digests = new HashSet<>();
        if (info == null) return digests;
        Signature[] signatures = null;
        if (Build.VERSION.SDK_INT >= 28) {
            SigningInfo signingInfo = info.signingInfo;
            if (signingInfo != null) {
                signatures = signingInfo.hasMultipleSigners()
                    ? signingInfo.getApkContentsSigners()
                    : signingInfo.getSigningCertificateHistory();
                if (signatures == null || signatures.length == 0) {
                    signatures = signingInfo.getApkContentsSigners();
                }
            }
        } else {
            signatures = info.signatures;
        }
        if (signatures == null) return digests;
        try {
            for (Signature sig : signatures) {
                if (sig == null) continue;
                byte[] hash = MessageDigest.getInstance("SHA-256").digest(sig.toByteArray());
                StringBuilder hex = new StringBuilder(64);
                for (byte b : hash) hex.append(String.format(Locale.ROOT, "%02x", b));
                digests.add(hex.toString());
            }
        } catch (Exception ignored) {
        }
        return digests;
    }

    // ---- HTTPS transport with strict allowlist & redirect validation --------------------------------------------

    static boolean isAllowedHttpsUrl(String raw) {
        if (raw == null || raw.isEmpty()) return false;
        try {
            URI uri = new URI(raw);
            if (!"https".equalsIgnoreCase(uri.getScheme())) return false;
            if (uri.getUserInfo() != null) return false;
            int port = uri.getPort();
            if (port != -1 && port != 443) return false;
            String host = uri.getHost();
            return host != null && ALLOWED_HOSTS.contains(host.toLowerCase(Locale.ROOT));
        } catch (Exception e) {
            return false;
        }
    }

    private static byte[] fetchBytes(
        String url,
        String accept,
        int maxBytes,
        String installedVersion,
        Remote.Cancellation cancel
    ) throws Exception {
        HttpsURLConnection connection = openFollowingAllowedRedirects(url, accept, installedVersion, cancel);
        try {
            int code = connection.getResponseCode();
            if (code != 200) {
                throw new UpdateException("http_error", "HTTP " + code);
            }
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            try (InputStream in = connection.getInputStream()) {
                int n;
                while ((n = in.read(buf)) >= 0) {
                    if (cancel != null && (cancel.isCancelled() || Thread.currentThread().isInterrupted())) {
                        throw new Remote.Cancelled();
                    }
                    if (out.size() + n > maxBytes) {
                        throw new UpdateException("invalid_size", "response exceeds maximum size");
                    }
                    out.write(buf, 0, n);
                }
            }
            return out.toByteArray();
        } catch (Exception e) {
            if (cancel != null && cancel.isCancelled()) throw new Remote.Cancelled();
            throw e;
        } finally {
            if (cancel != null) cancel.unregister(connection);
            connection.disconnect();
        }
    }

    private static HttpsURLConnection openFollowingAllowedRedirects(
        String startUrl,
        String accept,
        String installedVersion,
        Remote.Cancellation cancel
    ) throws Exception {
        String currentUrl = startUrl;
        for (int hops = 0; hops <= MAX_REDIRECTS; hops++) {
            if (cancel != null && (cancel.isCancelled() || Thread.currentThread().isInterrupted())) {
                throw new Remote.Cancelled();
            }
            if (!isAllowedHttpsUrl(currentUrl)) {
                throw new UpdateException("untrusted_url", "redirect to disallowed host");
            }
            HttpsURLConnection connection = (HttpsURLConnection) new URL(currentUrl).openConnection();
            if (cancel != null) cancel.register(connection);
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(CONNECT_TIMEOUT_MS);
            connection.setReadTimeout(READ_TIMEOUT_MS);
            connection.setUseCaches(false);
            connection.setRequestProperty("Accept", accept);
            connection.setRequestProperty("User-Agent", "XuenessRemote/" + installedVersion);
            connection.setSSLSocketFactory(modernTlsFactory());
            int status;
            try {
                status = connection.getResponseCode();
            } catch (IOException e) {
                if (cancel != null) cancel.unregister(connection);
                connection.disconnect();
                if (cancel != null && cancel.isCancelled()) throw new Remote.Cancelled();
                throw e;
            }
            if (status == HttpURLConnection.HTTP_MOVED_PERM
                || status == HttpURLConnection.HTTP_MOVED_TEMP
                || status == HttpURLConnection.HTTP_SEE_OTHER
                || status == 307
                || status == 308) {
                String location = connection.getHeaderField("Location");
                if (cancel != null) cancel.unregister(connection);
                connection.disconnect();
                if (location == null || location.trim().isEmpty()) {
                    throw new UpdateException("http_error", "empty redirect location");
                }
                currentUrl = new URI(currentUrl).resolve(location.trim()).toString();
                continue;
            }
            return connection;
        }
        throw new UpdateException("http_error", "too many redirects");
    }

    private static SSLSocketFactory modernTlsFactory() throws Exception {
        SSLContext context = SSLContext.getInstance("TLS");
        context.init(null, null, null);
        final SSLSocketFactory delegate = context.getSocketFactory();
        return new SSLSocketFactory() {
            @Override public String[] getDefaultCipherSuites() { return delegate.getDefaultCipherSuites(); }
            @Override public String[] getSupportedCipherSuites() { return delegate.getSupportedCipherSuites(); }
            @Override public java.net.Socket createSocket(java.net.Socket s, String h, int p, boolean autoClose) throws IOException {
                return harden(delegate.createSocket(s, h, p, autoClose));
            }
            @Override public java.net.Socket createSocket(String h, int p) throws IOException {
                return harden(delegate.createSocket(h, p));
            }
            @Override public java.net.Socket createSocket(String h, int p, java.net.InetAddress lh, int lp) throws IOException {
                return harden(delegate.createSocket(h, p, lh, lp));
            }
            @Override public java.net.Socket createSocket(java.net.InetAddress h, int p) throws IOException {
                return harden(delegate.createSocket(h, p));
            }
            @Override public java.net.Socket createSocket(java.net.InetAddress h, int p, java.net.InetAddress lh, int lp) throws IOException {
                return harden(delegate.createSocket(h, p, lh, lp));
            }
            private java.net.Socket harden(java.net.Socket socket) {
                if (socket instanceof SSLSocket ssl) {
                    String[] supported = ssl.getSupportedProtocols();
                    java.util.List<String> modern = new java.util.ArrayList<>();
                    for (String proto : supported) {
                        if ("TLSv1.3".equals(proto) || "TLSv1.2".equals(proto)) modern.add(proto);
                    }
                    if (!modern.isEmpty()) ssl.setEnabledProtocols(modern.toArray(new String[0]));
                }
                return socket;
            }
        };
    }

    private static byte[] decodeHex(String hex) {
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
}
