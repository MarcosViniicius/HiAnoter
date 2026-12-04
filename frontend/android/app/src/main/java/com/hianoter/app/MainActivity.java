package com.hianoter.app;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;

import com.chaquo.python.Python;
import com.chaquo.python.android.AndroidPlatform;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    private static final String TAG = "HiAnoter";
    private static final int REQUEST_STARTUP_NOTIFICATIONS = 4739;
    private AppUpdateController appUpdateController;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(AdMobPlugin.class);
        registerPlugin(AudioDownloadPlugin.class);
        registerPlugin(InterfaceLanguagePlugin.class);
        registerPlugin(NativeAudioRecorderPlugin.class);
        super.onCreate(savedInstanceState);
        appUpdateController = new AppUpdateController(this);
        TranscriptionService.initialize(this);
        startPythonBackend();
    }

    @Override
    public void onResume() {
        super.onResume();
        TranscriptionService.resumePending();
        if (appUpdateController != null) {
            appUpdateController.onResume();
        }
    }

    @Override
    public void onDestroy() {
        if (appUpdateController != null) {
            appUpdateController.onDestroy();
        }
        super.onDestroy();
    }

    @Override
    protected void onPostResume() {
        super.onPostResume();
        requestStartupNotifications();
    }

    private void requestStartupNotifications() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return;

        var preferences = getPreferences(Context.MODE_PRIVATE);
        String key = "startup_notification_permission_checked";
        if (preferences.getBoolean(key, false)) return;
        preferences.edit().putBoolean(key, true).apply();

        String permission = Manifest.permission.POST_NOTIFICATIONS;
        if (checkSelfPermission(permission) != PackageManager.PERMISSION_GRANTED
                && !shouldShowRequestPermissionRationale(permission)) {
            requestPermissions(new String[]{permission}, REQUEST_STARTUP_NOTIFICATIONS);
        }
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
                Python.getInstance().getModule("android_boot").callAttr(
                        "start", filesDir, BuildConfig.SPONSORED_API_URL, BundledOpenRouter.apiKey());
                Log.i(TAG, "Backend Python embarcado iniciado (127.0.0.1:8765).");
            } catch (Throwable t) {
                Log.e(TAG, "Falha ao iniciar o backend Python embarcado.", t);
            }
        }, "hinoter-python-boot").start();
    }
}
