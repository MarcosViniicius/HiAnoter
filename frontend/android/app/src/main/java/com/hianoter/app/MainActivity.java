package com.hianoter.app;

import android.os.Bundle;
import android.util.Log;

import com.chaquo.python.Python;
import com.chaquo.python.android.AndroidPlatform;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    private static final String TAG = "HiAnoter";

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        startPythonBackend();
    }

    /**
     * Sobe o backend Python embarcado (FastAPI + Whisper) em 127.0.0.1:8765.
     * O frontend (WebView) aguarda /api/health responder antes de renderizar.
     */
    private void startPythonBackend() {
        final String filesDir = getFilesDir() == null ? "" : getFilesDir().getAbsolutePath();
        new Thread(() -> {
            try {
                if (!Python.isStarted()) {
                    Python.start(new AndroidPlatform(getApplicationContext()));
                }
                Python.getInstance().getModule("android_boot").callAttr("start", filesDir);
                Log.i(TAG, "Backend Python embarcado iniciado (127.0.0.1:8765).");
            } catch (Throwable t) {
                Log.e(TAG, "Falha ao iniciar o backend Python embarcado.", t);
            }
        }, "hinoter-python-boot").start();
    }
}
