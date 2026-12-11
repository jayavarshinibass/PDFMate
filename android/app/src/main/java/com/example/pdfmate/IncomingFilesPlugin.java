package com.example.pdfmate;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Files other apps hand to PDFMate ("Open with" / "Share to"). MainActivity copies them into the
 * app's cache; the web app takes them with take() on start and hears about later ones through
 * the "files" event. Each entry: { path: "file:///...", name, mime }.
 */
@CapacitorPlugin(name = "IncomingFiles")
public class IncomingFilesPlugin extends Plugin {
    private static final JSArray pending = new JSArray();
    private static IncomingFilesPlugin instance;

    @Override
    public void load() {
        instance = this;
    }

    /** Called by MainActivity (any thread) once files are copied. */
    static synchronized void offer(JSArray files) {
        IncomingFilesPlugin p = instance;
        if (p != null && p.hasListeners("files")) {
            JSObject data = new JSObject();
            data.put("files", files);
            p.notifyListeners("files", data);
            return;
        }
        for (int i = 0; i < files.length(); i++) pending.put(files.opt(i));
    }

    @PluginMethod
    public void take(PluginCall call) {
        JSObject ret = new JSObject();
        synchronized (IncomingFilesPlugin.class) {
            JSArray out = new JSArray();
            for (int i = 0; i < pending.length(); i++) out.put(pending.opt(i));
            while (pending.length() > 0) pending.remove(0);
            ret.put("files", out);
        }
        call.resolve(ret);
    }
}
