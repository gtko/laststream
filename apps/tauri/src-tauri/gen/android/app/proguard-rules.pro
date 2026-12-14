# R8 / ProGuard rules for Laststream Android (Tauri + Capacitor compat bridge + libmpv)

-keepattributes RuntimeVisibleAnnotations,AnnotationDefault,Signature,InnerClasses,EnclosingMethod,SourceFile,LineNumberTable

# Tauri Android runtime & plugin reflection (@TauriPlugin, @Command, @InvokeArg)
-keep class app.tauri.** { *; }
-keep @app.tauri.annotation.TauriPlugin class * { *; }
-keep @app.tauri.annotation.InvokeArg class * { *; }
-keepclassmembers class * {
    @app.tauri.annotation.Command *;
}

# Capacitor compatibility bridge & plugin reflection (@CapacitorPlugin, @PluginMethod, @PermissionCallback)
-keep class com.getcapacitor.** { *; }
-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }
-keepclassmembers class * {
    @com.getcapacitor.annotation.PluginMethod *;
    @com.getcapacitor.annotation.PermissionCallback *;
}

# Laststream Android plugin classes & entrypoints
-keep class com.laststream.app.LaststreamApp { *; }
-keep class com.laststream.app.MainActivity { *; }
-keep class com.laststream.app.bridge.** { *; }
-keep class com.laststream.app.display.** { *; }
-keep class com.laststream.app.downloads.** { *; }
-keep class com.laststream.app.mpv.** { *; }
-keep class com.laststream.app.push.** { *; }
-keep class com.laststream.app.update.** { *; }

# libmpv JNI bindings & EventObserver callbacks
-keep class dev.jdtech.mpv.** { *; }

# WebView JS interfaces
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
