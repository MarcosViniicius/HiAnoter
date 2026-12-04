package com.hianoter.app;

import android.content.Context;
import android.content.res.Configuration;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "HiAnoterInterfaceLanguage")
public final class InterfaceLanguagePlugin extends Plugin {
    private static final String PREFERENCES = "hianoter_interface";
    private static final String LANGUAGE = "language";
    private static final String THEME = "theme";

    @PluginMethod
    public void setLanguage(PluginCall call) {
        String language = "en".equals(call.getString("language")) ? "en" : "pt-BR";
        getContext().getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE).edit().putString(LANGUAGE, language).apply();
        getActivity().runOnUiThread(() -> {
            TranscriptionService.refreshLanguage(getContext());
            call.resolve();
        });
    }

    static boolean isEnglish(Context context) {
        return "en".equals(context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE).getString(LANGUAGE, "pt-BR"));
    }

    @PluginMethod
    public void setTheme(PluginCall call) {
        String theme = call.getString("theme", "system");
        if (!"dark".equals(theme) && !"light".equals(theme)) theme = "system";
        getContext().getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE).edit().putString(THEME, theme).apply();
        call.resolve();
    }

    static boolean usesDarkTheme(Context context) {
        String theme = context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE).getString(THEME, "system");
        if ("dark".equals(theme)) return true;
        if ("light".equals(theme)) return false;
        int night = context.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
        return night == Configuration.UI_MODE_NIGHT_YES;
    }
}
