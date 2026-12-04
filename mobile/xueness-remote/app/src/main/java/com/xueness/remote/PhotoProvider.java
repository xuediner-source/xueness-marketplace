package com.xueness.remote;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;

/**
 * One file the camera app may write and the page then reads: the photo the page asked for. Not exported; the camera
 * app gets a one-time grant through the capture intent.
 */
public final class PhotoProvider extends ContentProvider {
    private static final String AUTHORITY = "com.xueness.remote.photos";
    private static final java.util.regex.Pattern NAME = java.util.regex.Pattern.compile("^camera-\\d{1,19}\\.jpg$");

    /** A new photo address for one capture (each photo its own file, so a second photo cannot replace the first). */
    static Uri newPhoto() { return Uri.parse("content://" + AUTHORITY + "/camera-" + System.currentTimeMillis() + ".jpg"); }

    private File fileFor(Uri uri) throws FileNotFoundException {
        String name = uri.getLastPathSegment();
        if (getContext() == null || !AUTHORITY.equals(uri.getAuthority()) || name == null || !NAME.matcher(name).matches()) throw new FileNotFoundException(String.valueOf(uri));
        File dir = new File(getContext().getCacheDir(), "photos");
        if (!dir.isDirectory() && !dir.mkdirs()) throw new FileNotFoundException("no photo folder");
        return new File(dir, name);
    }

    @Override public boolean onCreate() { return true; }

    @Override public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        int flags = mode.contains("w") ? ParcelFileDescriptor.MODE_READ_WRITE | ParcelFileDescriptor.MODE_CREATE | ParcelFileDescriptor.MODE_TRUNCATE
            : ParcelFileDescriptor.MODE_READ_ONLY;
        return ParcelFileDescriptor.open(fileFor(uri), flags);
    }

    @Override public String getType(Uri uri) { return "image/jpeg"; }

    @Override public Cursor query(Uri uri, String[] projection, String selection, String[] args, String sortOrder) {
        try {
            File file = fileFor(uri);
            MatrixCursor cursor = new MatrixCursor(new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE });
            cursor.addRow(new Object[] { file.getName(), file.length() });
            return cursor;
        } catch (FileNotFoundException e) {
            return null;
        }
    }

    @Override public Uri insert(Uri uri, ContentValues values) { return null; }
    @Override public int delete(Uri uri, String selection, String[] args) { return 0; }
    @Override public int update(Uri uri, ContentValues values, String selection, String[] args) { return 0; }
}
