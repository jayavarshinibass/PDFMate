package com.example.pdfmate;

import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import android.os.Parcelable;
import android.provider.OpenableColumns;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(IncomingFilesPlugin.class);
        super.onCreate(savedInstanceState);
        // after the system restarts the app it re-delivers the old intent: don't open those files twice
        if (savedInstanceState == null) takeFiles(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        takeFiles(intent);
    }

    /** "Open with PDFMate" (VIEW) and "Share to PDFMate" (SEND / SEND_MULTIPLE). */
    @SuppressWarnings("deprecation")
    private void takeFiles(Intent intent) {
        if (intent == null || intent.getAction() == null) return;
        final List<Uri> uris = new ArrayList<>();
        String action = intent.getAction();
        if (Intent.ACTION_VIEW.equals(action) && intent.getData() != null) {
            uris.add(intent.getData());
        } else if (Intent.ACTION_SEND.equals(action)) {
            Parcelable p = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (p instanceof Uri) uris.add((Uri) p);
        } else if (Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            ArrayList<Parcelable> list = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (list != null) for (Parcelable p : list) if (p instanceof Uri) uris.add((Uri) p);
        }
        if (uris.isEmpty()) return;
        final ContentResolver resolver = getContentResolver();
        final File dir = new File(getCacheDir(), "incoming");
        // copy now, while we still have permission to read them (it ends with this activity)
        new Thread(() -> {
            dir.mkdirs();
            // forget files handed over more than a day ago
            File[] old = dir.listFiles();
            if (old != null) for (File f : old) if (System.currentTimeMillis() - f.lastModified() > 24L * 3600 * 1000) f.delete();
            JSArray files = new JSArray();
            int n = 0;
            for (Uri uri : uris) {
                try {
                    String name = displayName(resolver, uri);
                    String mime = resolver.getType(uri);
                    File out = new File(dir, System.currentTimeMillis() + "-" + (n++) + "-" + name);
                    try (InputStream in = resolver.openInputStream(uri); OutputStream os = new FileOutputStream(out)) {
                        if (in == null) continue;
                        byte[] buf = new byte[64 * 1024];
                        int r;
                        while ((r = in.read(buf)) != -1) os.write(buf, 0, r);
                    }
                    JSObject f = new JSObject();
                    f.put("path", Uri.fromFile(out).toString());
                    f.put("name", name);
                    f.put("mime", mime == null ? "" : mime);
                    files.put(f);
                } catch (Exception e) {
                    // unreadable file: skip it, the others still open
                }
            }
            if (files.length() > 0) IncomingFilesPlugin.offer(files);
        }).start();
    }

    private static String displayName(ContentResolver resolver, Uri uri) {
        String name = null;
        if ("content".equals(uri.getScheme())) {
            try (Cursor c = resolver.query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
                if (c != null && c.moveToFirst()) name = c.getString(0);
            } catch (Exception ignored) {}
        }
        if (name == null) name = uri.getLastPathSegment();
        if (name == null || name.isEmpty()) name = "file";
        // keep only the file name: no folders, nothing that could step outside our cache folder
        name = name.replaceAll("[\\\\/:*?\"<>|\\x00-\\x1f]", "_");
        if (name.startsWith(".")) name = "_" + name;
        return name.length() > 120 ? name.substring(name.length() - 120) : name;
    }
}
