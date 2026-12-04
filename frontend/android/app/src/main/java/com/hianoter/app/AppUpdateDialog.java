package com.hianoter.app;

import android.app.Activity;
import android.app.Dialog;
import android.content.Context;
import android.content.res.ColorStateList;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.view.Gravity;
import android.view.Window;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import androidx.core.view.ViewCompat;

final class AppUpdateDialog {
    private AppUpdateDialog() {}

    static Dialog show(Activity activity, String title, String message, String primaryLabel,
                       String secondaryLabel, Runnable onPrimary, Runnable onSecondary, Runnable onCancel) {
        boolean dark = InterfaceLanguagePlugin.usesDarkTheme(activity);
        int surface = dark ? 0xff1c1914 : 0xffffffff;
        int highlight = dark ? 0xff222a22 : 0xffeff7f3;
        int outline = dark ? 0xff383228 : 0xffe5e0d4;
        int ink = dark ? 0xfff2efe8 : 0xff1d1a15;
        int softInk = dark ? 0xffb8b0a2 : 0xff5a544a;
        int accentSoft = dark ? 0xff14352f : 0xffe1f2ee;
        int accent = 0xff0e6e62;

        Dialog dialog = new Dialog(activity);
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
        dialog.setTitle(title);

        ScrollView scroll = new ScrollView(activity);
        scroll.setClipToOutline(true);
        GradientDrawable panel = new GradientDrawable(GradientDrawable.Orientation.TL_BR, new int[]{highlight, surface, surface});
        panel.setCornerRadius(dp(activity, 26));
        panel.setStroke(dp(activity, 1), outline);
        scroll.setBackground(panel);

        LinearLayout content = new LinearLayout(activity);
        content.setOrientation(LinearLayout.VERTICAL);
        ViewCompat.setAccessibilityPaneTitle(content, title);
        content.setPadding(dp(activity, 20), dp(activity, 20), dp(activity, 20), dp(activity, 16));
        scroll.addView(content);

        ImageView mark = new ImageView(activity);
        mark.setImageResource(R.drawable.splash_logo);
        mark.setScaleType(ImageView.ScaleType.FIT_CENTER);
        mark.setPadding(dp(activity, 5), dp(activity, 5), dp(activity, 5), dp(activity, 5));
        mark.setBackground(rounded(activity, accentSoft, 16));
        mark.setImportantForAccessibility(ImageView.IMPORTANT_FOR_ACCESSIBILITY_NO);
        content.addView(mark, new LinearLayout.LayoutParams(dp(activity, 52), dp(activity, 52)));

        TextView heading = new TextView(activity);
        heading.setText(title);
        heading.setTextSize(25);
        heading.setTextColor(ink);
        heading.setTypeface(Typeface.SERIF, Typeface.BOLD);
        ViewCompat.setAccessibilityHeading(heading, true);
        addText(content, heading, 13);

        TextView body = new TextView(activity);
        body.setText(message);
        body.setTextSize(14);
        body.setTextColor(softInk);
        body.setLineSpacing(dp(activity, 3), 1);
        addText(content, body, 6);

        Button primary = action(activity, primaryLabel, Color.WHITE, accent, 0x33ffffff, dialog, onPrimary);
        Button secondary = action(activity, secondaryLabel, ink, accentSoft, 0x260e6e62, dialog, onSecondary);
        Configuration config = activity.getResources().getConfiguration();
        LinearLayout actions = new LinearLayout(activity);
        boolean stack = config.screenWidthDp < 320 || config.fontScale > 1.2f;
        actions.setOrientation(stack ? LinearLayout.VERTICAL : LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams actionsParams = new LinearLayout.LayoutParams(-1, -2);
        actionsParams.topMargin = dp(activity, 18);
        content.addView(actions, actionsParams);
        if (stack) {
            actions.addView(primary, new LinearLayout.LayoutParams(-1, -2));
            LinearLayout.LayoutParams secondaryParams = new LinearLayout.LayoutParams(-1, -2);
            secondaryParams.topMargin = dp(activity, 8);
            actions.addView(secondary, secondaryParams);
        } else {
            actions.addView(secondary, new LinearLayout.LayoutParams(0, -2, 1));
            LinearLayout.LayoutParams primaryParams = new LinearLayout.LayoutParams(0, -2, 1.35f);
            primaryParams.setMarginStart(dp(activity, 8));
            actions.addView(primary, primaryParams);
        }

        dialog.setContentView(scroll);
        dialog.setCanceledOnTouchOutside(onCancel != null);
        dialog.setCancelable(onCancel != null);
        if (onCancel != null) dialog.setOnCancelListener(ignored -> onCancel.run());
        Window window = dialog.getWindow();
        if (window != null) {
            window.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
            window.addFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND);
            window.setDimAmount(0.55f);
            window.setGravity(Gravity.CENTER);
        }
        dialog.show();
        if (window != null) {
            int width = Math.min(dp(activity, 420), activity.getResources().getDisplayMetrics().widthPixels - dp(activity, 24));
            window.setLayout(width, WindowManager.LayoutParams.WRAP_CONTENT);
        }
        return dialog;
    }

    private static void addText(LinearLayout parent, TextView view, int marginDp) {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, -2);
        params.topMargin = dp(parent.getContext(), marginDp);
        parent.addView(view, params);
    }

    private static Button action(Activity activity, String label, int textColor, int background, int ripple,
                                 Dialog dialog, Runnable callback) {
        Button button = new Button(activity);
        button.setAllCaps(false);
        button.setText(label);
        button.setTextColor(textColor);
        button.setTextSize(14);
        button.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        button.setMinHeight(dp(activity, 48));
        button.setPadding(dp(activity, 10), dp(activity, 8), dp(activity, 10), dp(activity, 8));
        button.setBackground(new RippleDrawable(ColorStateList.valueOf(ripple), rounded(activity, background, 26), null));
        button.setOnClickListener(view -> {
            dialog.dismiss();
            callback.run();
        });
        return button;
    }

    private static GradientDrawable rounded(Activity activity, int color, int radius) {
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(color);
        shape.setCornerRadius(dp(activity, radius));
        return shape;
    }

    private static int dp(Context context, int value) {
        return Math.round(value * context.getResources().getDisplayMetrics().density);
    }
}
