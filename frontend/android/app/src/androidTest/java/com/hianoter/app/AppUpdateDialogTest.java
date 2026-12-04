package com.hianoter.app;

import android.app.Dialog;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.os.SystemClock;

import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.File;
import java.io.FileOutputStream;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import static androidx.test.espresso.Espresso.onView;
import static androidx.test.espresso.Espresso.pressBack;
import static androidx.test.espresso.action.ViewActions.click;
import static androidx.test.espresso.assertion.ViewAssertions.matches;
import static androidx.test.espresso.matcher.RootMatchers.isDialog;
import static androidx.test.espresso.matcher.ViewMatchers.isDisplayed;
import static androidx.test.espresso.matcher.ViewMatchers.withText;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;

@RunWith(AndroidJUnit4.class)
public class AppUpdateDialogTest {
    @Test
    public void mandatoryUpdateStaysOpenOnBackAndOffersRetry() throws Exception {
        AtomicInteger action = new AtomicInteger();
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            scenario.onActivity(activity -> AppUpdateDialog.show(activity, "Atualização obrigatória",
                    "Há uma nova versão do HiAnoter disponível há mais de 7 dias. Atualize agora para continuar usando o aplicativo.",
                    "Atualizar agora", "Sair",
                    action::incrementAndGet, () -> action.set(-1), null));
            onView(withText("Atualização obrigatória")).inRoot(isDialog()).check(matches(isDisplayed()));
            pressBack();
            onView(withText("Atualização obrigatória")).inRoot(isDialog()).check(matches(isDisplayed()));
            captureIfRequested("atualizacao-android.png");
            onView(withText("Atualizar agora")).inRoot(isDialog()).perform(click());
            assertEquals(1, action.get());
        }
    }

    @Test
    public void optionalRestartCanBeDeferredInDarkTheme() throws Exception {
        AtomicInteger action = new AtomicInteger();
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        SharedPreferences preferences = context.getSharedPreferences("hianoter_interface", Context.MODE_PRIVATE);
        String previous = preferences.getString("theme", null);
        AtomicReference<Dialog> dialog = new AtomicReference<>();
        try (ActivityScenario<MainActivity> scenario = ActivityScenario.launch(MainActivity.class)) {
            scenario.onActivity(activity -> {
                preferences.edit().putString("theme", "dark").apply();
                dialog.set(AppUpdateDialog.show(activity, "Atualização pronta",
                        "A nova versão do HiAnoter foi baixada. Reinicie o aplicativo para concluir a instalação.",
                        "Reiniciar agora", "Depois", () -> action.set(1), () -> action.set(2), () -> action.set(3)));
            });
            onView(withText("Atualização pronta")).inRoot(isDialog()).check(matches(isDisplayed()));
            captureIfRequested("reinicio-android.png");
            onView(withText("Depois")).inRoot(isDialog()).perform(click());
            assertEquals(2, action.get());
            scenario.onActivity(activity -> assertFalse(dialog.get().isShowing()));
        } finally {
            preferences.edit().putString("theme", previous).apply();
        }
    }

    private static void captureIfRequested(String name) throws Exception {
        if (!"true".equals(InstrumentationRegistry.getArguments().getString("captureUpdateDialogs"))) return;
        var instrumentation = InstrumentationRegistry.getInstrumentation();
        SystemClock.sleep(400);
        Bitmap screenshot = instrumentation.getUiAutomation().takeScreenshot();
        try (FileOutputStream out = new FileOutputStream(new File(instrumentation.getTargetContext().getExternalFilesDir(null), name))) {
            screenshot.compress(Bitmap.CompressFormat.PNG, 100, out);
        } finally {
            screenshot.recycle();
        }
    }
}
