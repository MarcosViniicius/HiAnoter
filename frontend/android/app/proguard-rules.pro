# Capacitor 8.5.3 reads these annotations at runtime to expose its plugins to JavaScript.
-keep @interface com.getcapacitor.annotation.** { *; }
-keep @interface com.getcapacitor.PluginMethod { *; }
-keep class com.getcapacitor.** { *; }
-keepclassmembers class * {
    @com.getcapacitor.PluginMethod <methods>;
}

# App plugins + Chaquopy/JNI entry points are looked up by name.
-keep,includedescriptorclasses class com.hianoter.app.** { *; }
-keep interface com.hianoter.app.HianoterNative$ProgressCallback { *; }

# AdMob / UMP
-keep class com.google.android.gms.ads.** { *; }
-keep class com.google.android.ump.** { *; }
