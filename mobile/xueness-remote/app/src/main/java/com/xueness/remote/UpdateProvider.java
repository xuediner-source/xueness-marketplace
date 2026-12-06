package com.xueness.remote;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;
import java.util.Arrays;
import java.util.List;
import java.util.regex.Pattern;

/**
 * Strictly read-only ContentProvider that hands a verified APK from {@code cacheDir/updates/} to Android's package
 * installer via a one-time URI grant. Not exported; refuses all write modes and any non-matching filename.
 */
public final class UpdateProvider extends ContentProvider {
    private static final String AUTHORITY = "com.xueness.remote.updates";
    private static final String APK_MIME = "application/vnd.android.package-archive";
    private static final String[] DEFAULT_PROJECTION = { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE };
    private static final Pattern NAME = Pattern.compile("^xueness-(?:0|[1-9][0-9]*)\\.(?:0|[1-9][0-9]*)\\.(?:0|[1-9][0-9]*)\\.apk$");

    static Uri uriFor(String fileName) {
        if (fileName == null || !NAME.matcher(fileName).matches()) {
            throw new IllegalArgumentException("invalid update apk name");
        }
        return Uri.parse("content://" + AUTHORITY + "/" + fileName);
    }

    static boolean isValidUpdateUri(Uri uri) {
        if (uri == null || !AUTHORITY.equals(uri.getAuthority())) return false;
        List<String> segments = uri.getPathSegments();
        return segments != null && segments.size() == 1 && NAME.matcher(segments.get(0)).matches();
    }

    static File updatesDir(Context context, boolean create) throws FileNotFoundException {
        if (context == null) throw new FileNotFoundException("no context");
        File dir = new File(context.getCacheDir(), "updates");
        if (create && !dir.isDirectory() && !dir.mkdirs()) {
            throw new FileNotFoundException("no updates folder");
        }
        return dir;
    }

    static File fileForName(Context context, String fileName, boolean createDir) throws FileNotFoundException {
        if (fileName == null || !NAME.matcher(fileName).matches()) {
            throw new FileNotFoundException("invalid apk name");
        }
        return new File(updatesDir(context, createDir), fileName);
    }

    static File fileForUri(Context context, Uri uri) throws FileNotFoundException {
        if (!isValidUpdateUri(uri)) {
            throw new FileNotFoundException(String.valueOf(uri));
        }
        return new File(updatesDir(context, false), uri.getPathSegments().get(0));
    }

    static void cleanupUpdates(Context context, String keepFileName) {
        if (context == null) return;
        File dir = new File(context.getCacheDir(), "updates");
        File[] files = dir.listFiles();
        if (files == null) return;
        for (File f : files) {
            if (f.isFile() && !f.getName().equals(keepFileName)) {
                f.delete();
            }
        }
    }

    @Override public boolean onCreate() { return true; }

    @Override public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        if (!"r".equals(mode)) {
            throw new SecurityException("UpdateProvider is read-only");
        }
        File file = fileForUri(getContext(), uri);
        if (!file.isFile() || file.length() <= 0) {
            throw new FileNotFoundException(String.valueOf(uri));
        }
        return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override public String getType(Uri uri) {
        return isValidUpdateUri(uri) ? APK_MIME : null;
    }

    @Override public Cursor query(Uri uri, String[] projection, String selection, String[] args, String sortOrder) {
        try {
            File file = fileForUri(getContext(), uri);
            if (!file.isFile()) return null;
            String[] requested = projection == null ? DEFAULT_PROJECTION : projection;
            String[] cols = new String[requested.length];
            Object[] values = new Object[requested.length];
            int count = 0;
            for (String col : requested) {
                if (OpenableColumns.DISPLAY_NAME.equals(col)) {
                    cols[count] = OpenableColumns.DISPLAY_NAME;
                    values[count++] = file.getName();
                } else if (OpenableColumns.SIZE.equals(col)) {
                    cols[count] = OpenableColumns.SIZE;
                    values[count++] = file.length();
                }
            }
            MatrixCursor cursor = new MatrixCursor(Arrays.copyOf(cols, count), 1);
            cursor.addRow(Arrays.copyOf(values, count));
            return cursor;
        } catch (FileNotFoundException e) {
            return null;
        }
    }

    @Override public Uri insert(Uri uri, ContentValues values) { return null; }
    @Override public int delete(Uri uri, String selection, String[] args) { return 0; }
    @Override public int update(Uri uri, ContentValues values, String selection, String[] args) { return 0; }
}
