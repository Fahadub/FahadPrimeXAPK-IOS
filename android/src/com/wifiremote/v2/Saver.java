package com.wifiremote.v2;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.webkit.MimeTypeMap;
import android.webkit.URLUtil;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.UnsupportedEncodingException;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLDecoder;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Files from the PC (Files, then Download) go to the phone's Downloads folder. */
final class Saver {
    private static final Pattern STAR = Pattern.compile("filename\\*\\s*=\\s*(?:UTF-8|utf-8)''([^;\\s]+)");
    private static final Pattern PLAIN = Pattern.compile("filename\\s*=\\s*\"([^\"]*)\"");

    private Saver() {
    }

    /** The file's real name: the PC sends it twice, as UTF-8 (Arabic names) and as plain ASCII. */
    static String fileName(String url, String disposition, String mime) {
        String name = null;
        if (disposition != null) {
            Matcher m = STAR.matcher(disposition);
            if (m.find()) {
                try {
                    name = URLDecoder.decode(m.group(1).replace("+", "%2B"), "UTF-8");
                } catch (UnsupportedEncodingException | IllegalArgumentException ignored) {
                    name = null;
                }
            }
            if (name == null || name.isEmpty()) {
                m = PLAIN.matcher(disposition);
                if (m.find()) {
                    name = m.group(1);
                }
            }
        }
        if (name == null || name.trim().isEmpty()) {
            name = URLUtil.guessFileName(url, disposition, mime);
        }
        name = name.replaceAll("[\\u0000-\\u001f/\\\\:*?\"<>|]", "_").trim();
        while (name.startsWith(".")) {
            name = name.substring(1);
        }
        if (name.isEmpty()) {
            name = "file";
        }
        if (name.length() > 120) {
            int dot = name.lastIndexOf('.');
            String ext = dot > 0 && name.length() - dot <= 10 ? name.substring(dot) : "";
            name = name.substring(0, 120 - ext.length()) + ext;
        }
        return name;
    }

    static String mimeFor(String name, String given) {
        if (given != null && !given.isEmpty() && !given.startsWith("application/octet-stream")) {
            int semi = given.indexOf(';');
            return (semi > 0 ? given.substring(0, semi) : given).trim();
        }
        int dot = name.lastIndexOf('.');
        String byExt = dot > 0 ? MimeTypeMap.getSingleton().getMimeTypeFromExtension(
                name.substring(dot + 1).toLowerCase(java.util.Locale.ROOT)) : null;
        return byExt != null ? byExt : "application/octet-stream";
    }

    /** Downloads url into Downloads; returns the name it was saved under. */
    static String save(Context ctx, String url, String disposition, String mime) throws IOException {
        String name = fileName(url, disposition, mime);
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(8000);
        c.setReadTimeout(60000);
        try {
            int code = c.getResponseCode();
            if (code != 200) {
                throw new Net.HttpError(code);
            }
            String type = mimeFor(name, c.getContentType() != null ? c.getContentType() : mime);
            try (InputStream in = c.getInputStream()) {
                if (Build.VERSION.SDK_INT >= 29) {
                    return toMediaStore(ctx, in, name, type);
                }
                return toFolder(ctx, in, name, type);
            }
        } finally {
            c.disconnect();
        }
    }

    private static String toMediaStore(Context ctx, InputStream in, String name, String type) throws IOException {
        ContentResolver cr = ctx.getContentResolver();
        ContentValues v = new ContentValues();
        v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
        v.put(MediaStore.MediaColumns.MIME_TYPE, type);
        v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
        v.put(MediaStore.MediaColumns.IS_PENDING, 1);
        Uri uri = cr.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
        if (uri == null) {
            throw new IOException("Downloads is not available");
        }
        boolean ok = false;
        try {
            try (OutputStream out = cr.openOutputStream(uri)) {
                if (out == null) {
                    throw new IOException("cannot write");
                }
                copy(in, out);
            }
            v.clear();
            v.put(MediaStore.MediaColumns.IS_PENDING, 0);
            cr.update(uri, v, null, null);
            ok = true;
        } finally {
            if (!ok) {
                cr.delete(uri, null, null);
            }
        }
        return name;
    }

    @SuppressWarnings("deprecation")
    private static String toFolder(Context ctx, InputStream in, String name, String type) throws IOException {
        File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
        if (!dir.isDirectory() && !dir.mkdirs()) {
            throw new IOException("Downloads is not available");
        }
        File f = new File(dir, name);
        int dot = name.lastIndexOf('.');
        String base = dot > 0 ? name.substring(0, dot) : name;
        String ext = dot > 0 ? name.substring(dot) : "";
        for (int n = 2; f.exists(); n++) {
            f = new File(dir, base + " (" + n + ")" + ext);
        }
        boolean ok = false;
        try (OutputStream out = new FileOutputStream(f)) {
            copy(in, out);
            ok = true;
        } finally {
            if (!ok) {
                //noinspection ResultOfMethodCallIgnored
                f.delete();
            }
        }
        MediaScannerConnection.scanFile(ctx, new String[]{f.getPath()}, new String[]{type}, null);
        return f.getName();
    }

    private static void copy(InputStream in, OutputStream out) throws IOException {
        byte[] buf = new byte[64 * 1024];
        int n;
        while ((n = in.read(buf)) > 0) {
            out.write(buf, 0, n);
        }
    }
}
