package com.xueness.remote;

import android.annotation.SuppressLint;
import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Matrix;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * One file the camera app may write and the page then reads: the photo the page asked for. Not exported; the camera
 * app gets a one-time grant through the capture intent.
 */
public final class PhotoProvider extends ContentProvider {
    private static final String AUTHORITY = "com.xueness.remote.photos";
    private static final String[] DEFAULT_PROJECTION = { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE };
    private static final Pattern NAME = Pattern.compile("^camera-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.jpg$");
    private static final long MAX_RAW_BYTES = 20L * 1024L * 1024L;
    private static final long REENCODE_BYTES_THRESHOLD = 4L * 1024L * 1024L;

    /** A new photo address for one capture using a random UUID filename. */
    static Uri newPhoto() {
        return Uri.parse("content://" + AUTHORITY + "/camera-" + UUID.randomUUID().toString().toLowerCase(Locale.ROOT) + ".jpg");
    }

    static boolean isValidPhotoUri(Uri uri) {
        if (uri == null || !AUTHORITY.equals(uri.getAuthority())) return false;
        List<String> segments = uri.getPathSegments();
        return segments != null && segments.size() == 1 && NAME.matcher(segments.get(0)).matches();
    }

    private static File photosDir(Context context, boolean create) throws FileNotFoundException {
        File dir = new File(context.getCacheDir(), "photos");
        if (create && !dir.isDirectory() && !dir.mkdirs()) {
            throw new FileNotFoundException("no photo folder");
        }
        return dir;
    }

    static File fileFor(Context context, Uri uri, boolean createDir) throws FileNotFoundException {
        if (context == null || !isValidPhotoUri(uri)) {
            throw new FileNotFoundException(String.valueOf(uri));
        }
        String name = uri.getPathSegments().get(0);
        return new File(photosDir(context, createDir), name);
    }

    private File fileFor(Uri uri, boolean createDir) throws FileNotFoundException {
        return fileFor(getContext(), uri, createDir);
    }

    static void deletePhoto(Context context, Uri uri) {
        if (context == null || !isValidPhotoUri(uri)) return;
        try {
            File file = fileFor(context, uri, false);
            if (file.exists()) file.delete();
        } catch (Exception ignored) {
        }
    }

    static void cleanupOldPhotos(Context context, long maxAgeMs) {
        if (context == null) return;
        File dir = new File(context.getCacheDir(), "photos");
        File[] files = dir.listFiles();
        if (files == null) return;
        long cutoff = System.currentTimeMillis() - maxAgeMs;
        for (File f : files) {
            if (f.isFile() && (f.length() == 0 || f.lastModified() < cutoff || f.getName().endsWith(".tmp"))) {
                f.delete();
            }
        }
    }

    static void deleteAllPhotos(Context context) {
        if (context == null) return;
        File dir = new File(context.getCacheDir(), "photos");
        File[] files = dir.listFiles();
        if (files == null) return;
        for (File f : files) {
            if (f.isFile()) f.delete();
        }
    }

    /**
     * Verify a captured photo is non-empty and downscale/re-encode to JPEG <= maxDimensionPx if oversized
     * or non-JPEG, applying EXIF orientation safely so uploads never OOM or exceed backend limits.
     */
    static boolean prepareCapturedPhoto(Context context, Uri uri, int maxDimensionPx) {
        File file;
        try {
            file = fileFor(context, uri, false);
        } catch (FileNotFoundException e) {
            return false;
        }
        if (!file.isFile() || file.length() <= 0) {
            if (file.exists()) file.delete();
            return false;
        }

        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        BitmapFactory.decodeFile(file.getAbsolutePath(), bounds);
        int width = bounds.outWidth;
        int height = bounds.outHeight;
        if (width <= 0 || height <= 0) {
            file.delete();
            return false;
        }

        boolean isJpeg = "image/jpeg".equalsIgnoreCase(bounds.outMimeType);
        boolean needsResize = Math.max(width, height) > maxDimensionPx;
        boolean tooLarge = file.length() > REENCODE_BYTES_THRESHOLD;
        if (!needsResize && isJpeg && !tooLarge) {
            return true;
        }

        int orientation = readExifOrientation(file);
        BitmapFactory.Options decodeOpts = new BitmapFactory.Options();
        decodeOpts.inSampleSize = computeSampleSize(width, height, maxDimensionPx);
        Bitmap decoded = null;
        Bitmap transformed = null;
        File temp = new File(file.getParentFile(), file.getName() + ".tmp");
        try {
            decoded = BitmapFactory.decodeFile(file.getAbsolutePath(), decodeOpts);
            if (decoded == null) {
                return isJpeg && file.length() <= MAX_RAW_BYTES;
            }
            Matrix matrix = buildTransformMatrix(decoded.getWidth(), decoded.getHeight(), maxDimensionPx, orientation);
            if (!matrix.isIdentity()) {
                transformed = Bitmap.createBitmap(decoded, 0, 0, decoded.getWidth(), decoded.getHeight(), matrix, true);
            }
            Bitmap output = transformed != null ? transformed : decoded;
            try (FileOutputStream out = new FileOutputStream(temp)) {
                if (!output.compress(Bitmap.CompressFormat.JPEG, 85, out)) {
                    throw new IllegalStateException("jpeg compress failed");
                }
            }
            if (temp.length() > 0 && temp.length() <= MAX_RAW_BYTES) {
                if (temp.renameTo(file)) return true;
                if (file.delete() && temp.renameTo(file)) return true;
            }
            return isJpeg && file.isFile() && file.length() > 0 && file.length() <= MAX_RAW_BYTES;
        } catch (OutOfMemoryError | Exception e) {
            return isJpeg && file.isFile() && file.length() > 0 && file.length() <= MAX_RAW_BYTES;
        } finally {
            if (transformed != null && transformed != decoded) transformed.recycle();
            if (decoded != null) decoded.recycle();
            if (temp.exists()) temp.delete();
        }
    }

    @SuppressLint("ExifInterface")
    private static int readExifOrientation(File file) {
        try {
            android.media.ExifInterface exif = new android.media.ExifInterface(file.getAbsolutePath());
            return exif.getAttributeInt(android.media.ExifInterface.TAG_ORIENTATION, android.media.ExifInterface.ORIENTATION_NORMAL);
        } catch (Exception e) {
            return android.media.ExifInterface.ORIENTATION_NORMAL;
        }
    }

    private static int computeSampleSize(int width, int height, int maxDim) {
        int sample = 1;
        int longest = Math.max(width, height);
        while (longest / (sample * 2) >= maxDim) {
            sample *= 2;
        }
        return sample;
    }

    @SuppressLint("ExifInterface")
    private static Matrix buildTransformMatrix(int width, int height, int maxDim, int orientation) {
        Matrix matrix = new Matrix();
        switch (orientation) {
            case android.media.ExifInterface.ORIENTATION_FLIP_HORIZONTAL:
                matrix.postScale(-1f, 1f);
                break;
            case android.media.ExifInterface.ORIENTATION_ROTATE_180:
                matrix.postRotate(180f);
                break;
            case android.media.ExifInterface.ORIENTATION_FLIP_VERTICAL:
                matrix.postScale(1f, -1f);
                break;
            case android.media.ExifInterface.ORIENTATION_TRANSPOSE:
                matrix.postRotate(90f);
                matrix.postScale(-1f, 1f);
                break;
            case android.media.ExifInterface.ORIENTATION_ROTATE_90:
                matrix.postRotate(90f);
                break;
            case android.media.ExifInterface.ORIENTATION_TRANSVERSE:
                matrix.postRotate(270f);
                matrix.postScale(-1f, 1f);
                break;
            case android.media.ExifInterface.ORIENTATION_ROTATE_270:
                matrix.postRotate(270f);
                break;
            default:
                break;
        }
        int longest = Math.max(width, height);
        if (longest > maxDim) {
            float scale = (float) maxDim / (float) longest;
            matrix.postScale(scale, scale);
        }
        return matrix;
    }

    // ---- ContentProvider overrides ------------------------------------------------------------------------------

    @Override public boolean onCreate() { return true; }

    @Override public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        if (mode == null) throw new IllegalArgumentException("mode must not be null");
        int flags;
        boolean createDir;
        switch (mode) {
            case "r":
                flags = ParcelFileDescriptor.MODE_READ_ONLY;
                createDir = false;
                break;
            case "w":
            case "wt":
                flags = ParcelFileDescriptor.MODE_WRITE_ONLY | ParcelFileDescriptor.MODE_CREATE | ParcelFileDescriptor.MODE_TRUNCATE;
                createDir = true;
                break;
            case "rw":
                flags = ParcelFileDescriptor.MODE_READ_WRITE | ParcelFileDescriptor.MODE_CREATE;
                createDir = true;
                break;
            case "rwt":
                flags = ParcelFileDescriptor.MODE_READ_WRITE | ParcelFileDescriptor.MODE_CREATE | ParcelFileDescriptor.MODE_TRUNCATE;
                createDir = true;
                break;
            case "wa":
                flags = ParcelFileDescriptor.MODE_WRITE_ONLY | ParcelFileDescriptor.MODE_CREATE | ParcelFileDescriptor.MODE_APPEND;
                createDir = true;
                break;
            default:
                throw new IllegalArgumentException("unsupported mode: " + mode);
        }
        return ParcelFileDescriptor.open(fileFor(uri, createDir), flags);
    }

    @Override public String getType(Uri uri) {
        return isValidPhotoUri(uri) ? "image/jpeg" : null;
    }

    @Override public Cursor query(Uri uri, String[] projection, String selection, String[] args, String sortOrder) {
        try {
            File file = fileFor(uri, false);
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
