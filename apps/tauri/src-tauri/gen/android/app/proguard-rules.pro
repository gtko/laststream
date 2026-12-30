-keepattributes RuntimeVisibleAnnotations,AnnotationDefault,Signature,InnerClasses,EnclosingMethod,SourceFile,LineNumberTable

-keep class app.tauri.** { *; }
-keep @app.tauri.annotation.TauriPlugin class * { *; }
-keep @app.tauri.annotation.InvokeArg class * { *; }
-keepclassmembers class * {
    @app.tauri.annotation.Command *;
}

-keep class com.getcapacitor.** { *; }
-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }
-keepclassmembers class * {
    @com.getcapacitor.annotation.PluginMethod *;
    @com.getcapacitor.annotation.PermissionCallback *;
}

-keep class com.laststream.app.LaststreamApp { *; }
-keep class com.laststream.app.MainActivity { *; }
-keep class com.laststream.app.bridge.** { *; }
-keep class com.laststream.app.display.** { *; }
-keep class com.laststream.app.downloads.** { *; }
-keep class com.laststream.app.mpv.** { *; }
-keep class com.laststream.app.push.** { *; }
-keep class com.laststream.app.update.** { *; }

-keep class dev.jdtech.mpv.** { *; }

-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
