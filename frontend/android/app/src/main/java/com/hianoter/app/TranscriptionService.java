package com.hianoter.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.util.Log;

import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

public final class TranscriptionService extends Service {
    private static final int FOREGROUND_ID = 4738;
    private static final String RUNNING_CHANNEL = "hianoter_transcription";
    private static final String RESULT_CHANNEL = "hianoter_transcription_results";
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static Context appContext;
    private static TranscriptionService running;
    private static int pendingCount;
    private static boolean startRequested;
    private PowerManager.WakeLock wakeLock;

    static void initialize(Context context) {
        appContext = context.getApplicationContext();
        createChannels(appContext);
    }

    static void resumePending() {
        updateService();
    }

    static void refreshLanguage(Context context) {
        createChannels(context);
        updateService();
    }

    // Chamado pelo backend embarcado, inclusive quando a WebView não está visível.
    public static void syncQueue(int count) {
        MAIN.post(() -> {
            pendingCount = count;
            updateService();
        });
    }

    private static void updateService() {
        if (appContext == null) return;
        if (running != null) {
            if (pendingCount == 0) {
                running.stopForeground(STOP_FOREGROUND_REMOVE);
                running.stopSelf();
                running = null;
            } else {
                NotificationManager manager = appContext.getSystemService(NotificationManager.class);
                if (manager.areNotificationsEnabled()) {
                    manager.notify(FOREGROUND_ID, ongoingNotification(appContext));
                }
            }
        } else if (pendingCount > 0 && !startRequested) {
            try {
                startRequested = true;
                ContextCompat.startForegroundService(appContext, new Intent(appContext, TranscriptionService.class));
            } catch (RuntimeException error) {
                startRequested = false;
                Log.w("HiAnoter", "O Android adiou o serviço até o app voltar à tela.", error);
            }
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        startRequested = false;
        running = this;
        int type = Build.VERSION.SDK_INT >= 35
                ? ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROCESSING : ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC;
        try {
            Notification notification = ongoingNotification(this);
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(FOREGROUND_ID, notification, type);
            } else {
                startForeground(FOREGROUND_ID, notification);
            }
        } catch (RuntimeException error) {
            Log.w("HiAnoter", "Não foi possível iniciar o serviço de transcrição.", error);
            stopSelf();
            return START_NOT_STICKY;
        }
        if (pendingCount == 0) {
            updateService();
        } else if (wakeLock == null) {
            PowerManager power = getSystemService(PowerManager.class);
            wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "HiAnoter:Transcription");
            wakeLock.acquire(6 * 60 * 60 * 1000L);
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onTimeout(int startId, int fgsType) {
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    @Override
    public void onDestroy() {
        if (running == this) running = null;
        if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    public static void notifyResult(String recordingId, boolean success) {
        MAIN.post(() -> {
            if (appContext == null) return;
            NotificationManager manager = appContext.getSystemService(NotificationManager.class);
            if (!manager.areNotificationsEnabled()) return;
            boolean english = InterfaceLanguagePlugin.isEnglish(appContext);
            Notification notification = notificationBuilder(appContext, RESULT_CHANNEL)
                    .setContentTitle(success ? (english ? "Transcription complete" : "Transcrição concluída")
                            : (english ? "Transcription failed" : "Não foi possível transcrever"))
                    .setContentText(success ? (english ? "Open HiAnoter to read the transcript." : "Abra o HiAnoter para consultar o texto.")
                            : (english ? "Your audio is saved. Open HiAnoter to try again." : "Seu áudio está salvo. Abra o HiAnoter para tentar novamente."))
                    .setAutoCancel(true)
                    .build();
            manager.notify(recordingId, FOREGROUND_ID, notification);
        });
    }

    private static Notification ongoingNotification(Context context) {
        boolean english = InterfaceLanguagePlugin.isEnglish(context);
        String body = pendingCount > 1
                ? pendingCount + (english ? " recordings processing or queued" : " áudios em processamento ou na fila")
                : (english ? "You can use other apps while you wait." : "Você pode usar outros apps enquanto aguarda.");
        return notificationBuilder(context, RUNNING_CHANNEL)
                .setContentTitle(english ? "Transcription in progress" : "Transcrição em andamento")
                .setContentText(body)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setProgress(0, 0, true)
                .build();
    }

    private static NotificationCompat.Builder notificationBuilder(Context context, String channel) {
        Intent open = new Intent(context, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent action = PendingIntent.getActivity(context, FOREGROUND_ID, open, PendingIntent.FLAG_IMMUTABLE);
        return new NotificationCompat.Builder(context, channel)
                .setSmallIcon(R.drawable.ic_stat_hianoter)
                .setContentIntent(action)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE);
    }

    private static void createChannels(Context context) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        boolean english = InterfaceLanguagePlugin.isEnglish(context);
        manager.createNotificationChannel(new NotificationChannel(RUNNING_CHANNEL,
                english ? "Transcription in progress" : "Transcrição em andamento", NotificationManager.IMPORTANCE_LOW));
        manager.createNotificationChannel(new NotificationChannel(RESULT_CHANNEL,
                english ? "Transcription results" : "Resultados de transcrição", NotificationManager.IMPORTANCE_DEFAULT));
    }
}
