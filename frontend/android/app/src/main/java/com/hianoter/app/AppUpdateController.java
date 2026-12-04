package com.hianoter.app;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;

import androidx.activity.result.ActivityResult;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.IntentSenderRequest;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.appcompat.app.AlertDialog;
import androidx.appcompat.app.AppCompatActivity;

import com.google.android.play.core.appupdate.AppUpdateInfo;
import com.google.android.play.core.appupdate.AppUpdateManager;
import com.google.android.play.core.appupdate.AppUpdateManagerFactory;
import com.google.android.play.core.appupdate.AppUpdateOptions;
import com.google.android.play.core.install.InstallStateUpdatedListener;
import com.google.android.play.core.install.model.AppUpdateType;
import com.google.android.play.core.install.model.InstallStatus;
import com.google.android.play.core.install.model.UpdateAvailability;

final class AppUpdateController {
    private static final String TAG = "HiAnoterUpdate";
    private static final String PREFERENCES = "hianoter_app_updates";
    private static final String KEY_INSTALLED_VERSION = "tracked_installed_version";
    private static final String KEY_FIRST_SEEN_OUTDATED_MS = "first_seen_outdated_ms";
    private static final String KEY_LAST_FLEXIBLE_VERSION = "last_flexible_prompt_version";

    private final AppCompatActivity activity;
    private final AppUpdateManager appUpdateManager;
    private final SharedPreferences preferences;
    private final ActivityResultLauncher<IntentSenderRequest> updateLauncher;
    private final InstallStateUpdatedListener installStateListener;

    private boolean checkingUpdate;
    private boolean updateFlowActive;
    private boolean restartDeferredThisSession;
    private int activeUpdateType = -1;
    private AlertDialog mandatoryDialog;
    private AlertDialog restartDialog;

    AppUpdateController(AppCompatActivity activity) {
        this.activity = activity;
        this.appUpdateManager = AppUpdateManagerFactory.create(activity.getApplicationContext());
        this.preferences = activity.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
        this.updateLauncher = activity.registerForActivityResult(
                new ActivityResultContracts.StartIntentSenderForResult(),
                this::onUpdateFlowResult);
        this.installStateListener = state -> {
            if (state.installStatus() == InstallStatus.DOWNLOADED) {
                activity.runOnUiThread(() -> showRestartDialog(false));
            }
        };
        syncInstalledVersion();
        this.appUpdateManager.registerListener(installStateListener);
    }

    void onResume() {
        if (updateFlowActive || isShowingDialog(mandatoryDialog)) return;
        checkForUpdates();
    }

    void onDestroy() {
        appUpdateManager.unregisterListener(installStateListener);
        dismissDialog(mandatoryDialog);
        dismissDialog(restartDialog);
    }

    private void checkForUpdates() {
        if (checkingUpdate || activity.isFinishing() || activity.isDestroyed()) return;
        checkingUpdate = true;

        appUpdateManager.getAppUpdateInfo()
                .addOnSuccessListener(activity, info -> {
                    checkingUpdate = false;
                    handleUpdateInfo(info);
                })
                .addOnFailureListener(activity, error -> {
                    checkingUpdate = false;
                    Log.d(TAG, "Verificação de atualização ignorada (offline ou fora da Play Store).", error);
                });
    }

    private void handleUpdateInfo(AppUpdateInfo info) {
        if (activity.isFinishing() || activity.isDestroyed()) return;

        int availability = info.updateAvailability();
        if (availability == UpdateAvailability.UPDATE_NOT_AVAILABLE) {
            clearOutdatedTimestamp();
            return;
        }

        long now = System.currentTimeMillis();
        long firstSeenOutdated = availability == UpdateAvailability.UPDATE_AVAILABLE
                ? ensureOutdatedTimestamp(now)
                : preferences.getLong(KEY_FIRST_SEEN_OUTDATED_MS, 0L);

        AppUpdatePolicy.Action action = AppUpdatePolicy.decide(
                info.installStatus() == InstallStatus.DOWNLOADED,
                availability == UpdateAvailability.DEVELOPER_TRIGGERED_UPDATE_IN_PROGRESS,
                availability == UpdateAvailability.UPDATE_AVAILABLE,
                info.availableVersionCode(),
                info.clientVersionStalenessDays(),
                firstSeenOutdated,
                now,
                preferences.getInt(KEY_LAST_FLEXIBLE_VERSION, -1),
                info.isUpdateTypeAllowed(AppUpdateType.IMMEDIATE),
                info.isUpdateTypeAllowed(AppUpdateType.FLEXIBLE));

        switch (action) {
            case COMPLETE_MANDATORY:
                showRestartDialog(true);
                break;
            case COMPLETE_FLEXIBLE:
                if (!restartDeferredThisSession) {
                    showRestartDialog(false);
                }
                break;
            case IMMEDIATE:
                startUpdateFlow(info, AppUpdateType.IMMEDIATE);
                break;
            case FLEXIBLE:
                startUpdateFlow(info, AppUpdateType.FLEXIBLE);
                break;
            case NONE:
            default:
                break;
        }
    }

    private void startUpdateFlow(AppUpdateInfo info, int updateType) {
        if (updateFlowActive || activity.isFinishing() || activity.isDestroyed()) return;

        updateFlowActive = true;
        activeUpdateType = updateType;
        try {
            boolean started = appUpdateManager.startUpdateFlowForResult(
                    info,
                    updateLauncher,
                    AppUpdateOptions.newBuilder(updateType).build());
            if (started) {
                if (updateType == AppUpdateType.FLEXIBLE) {
                    preferences.edit().putInt(KEY_LAST_FLEXIBLE_VERSION, info.availableVersionCode()).apply();
                }
            } else {
                resetActiveFlow();
                if (updateType == AppUpdateType.IMMEDIATE) {
                    showMandatoryUpdateDialog();
                }
            }
        } catch (RuntimeException error) {
            resetActiveFlow();
            Log.w(TAG, "Falha ao abrir fluxo de atualização da Play Store.", error);
            if (updateType == AppUpdateType.IMMEDIATE) {
                showMandatoryUpdateDialog();
            }
        }
    }

    private void onUpdateFlowResult(ActivityResult result) {
        int finishedType = activeUpdateType;
        resetActiveFlow();

        if (finishedType == AppUpdateType.IMMEDIATE && result.getResultCode() != Activity.RESULT_OK) {
            showMandatoryUpdateDialog();
        }
    }

    private void showMandatoryUpdateDialog() {
        if (activity.isFinishing() || activity.isDestroyed() || isShowingDialog(mandatoryDialog)) return;

        boolean english = InterfaceLanguagePlugin.isEnglish(activity);
        mandatoryDialog = new AlertDialog.Builder(activity)
                .setTitle(english ? "Update required" : "Atualização obrigatória")
                .setMessage(english
                        ? "A new version of HiAnoter has been available for over 7 days. Update now to continue using the app."
                        : "Há uma nova versão do HiAnoter disponível há mais de 7 dias. Atualize agora para continuar usando o aplicativo.")
                .setCancelable(false)
                .setPositiveButton(english ? "Update now" : "Atualizar agora", (dialog, which) -> {
                    mandatoryDialog = null;
                    checkForUpdates();
                })
                .setNegativeButton(english ? "Exit" : "Sair", (dialog, which) -> {
                    mandatoryDialog = null;
                    activity.finish();
                })
                .show();
    }

    private void showRestartDialog(boolean mandatory) {
        if (activity.isFinishing() || activity.isDestroyed() || isShowingDialog(restartDialog)) return;

        boolean english = InterfaceLanguagePlugin.isEnglish(activity);
        AlertDialog.Builder builder = new AlertDialog.Builder(activity)
                .setTitle(english ? "Update ready" : "Atualização pronta")
                .setMessage(english
                        ? "The new version of HiAnoter has been downloaded. Restart the app to finish installing."
                        : "A nova versão do HiAnoter foi baixada. Reinicie o aplicativo para concluir a instalação.")
                .setCancelable(!mandatory)
                .setPositiveButton(english ? "Restart now" : "Reiniciar agora", (dialog, which) -> {
                    restartDialog = null;
                    appUpdateManager.completeUpdate();
                });

        if (mandatory) {
            builder.setNegativeButton(english ? "Exit" : "Sair", (dialog, which) -> {
                restartDialog = null;
                activity.finish();
            });
        } else {
            builder.setNegativeButton(english ? "Later" : "Depois", (dialog, which) -> {
                restartDialog = null;
                restartDeferredThisSession = true;
            });
            builder.setOnCancelListener(dialog -> {
                restartDialog = null;
                restartDeferredThisSession = true;
            });
        }

        restartDialog = builder.show();
    }

    private void syncInstalledVersion() {
        int currentVersion = BuildConfig.VERSION_CODE;
        if (preferences.getInt(KEY_INSTALLED_VERSION, -1) != currentVersion) {
            preferences.edit()
                    .putInt(KEY_INSTALLED_VERSION, currentVersion)
                    .remove(KEY_FIRST_SEEN_OUTDATED_MS)
                    .remove(KEY_LAST_FLEXIBLE_VERSION)
                    .apply();
        }
    }

    private long ensureOutdatedTimestamp(long nowMillis) {
        long existing = preferences.getLong(KEY_FIRST_SEEN_OUTDATED_MS, 0L);
        if (existing > 0L) return existing;
        preferences.edit().putLong(KEY_FIRST_SEEN_OUTDATED_MS, nowMillis).apply();
        return nowMillis;
    }

    private void clearOutdatedTimestamp() {
        if (preferences.contains(KEY_FIRST_SEEN_OUTDATED_MS)) {
            preferences.edit().remove(KEY_FIRST_SEEN_OUTDATED_MS).apply();
        }
    }

    private void resetActiveFlow() {
        updateFlowActive = false;
        activeUpdateType = -1;
    }

    private static boolean isShowingDialog(AlertDialog dialog) {
        return dialog != null && dialog.isShowing();
    }

    private static void dismissDialog(AlertDialog dialog) {
        if (isShowingDialog(dialog)) {
            dialog.dismiss();
        }
    }
}
