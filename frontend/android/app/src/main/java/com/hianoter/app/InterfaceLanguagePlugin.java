package com.hianoter.app;

import android.content.Context;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "HiAnoterInterfaceLanguage")
public final class InterfaceLanguagePlugin extends Plugin {
    private static final String PREFERENCES = "hianoter_interface";
    private static final String LANGUAGE = "language";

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
}
