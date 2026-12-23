# Règles R8 de l'APK publié (en plus de proguard-android-optimize.txt et des règles livrées par les bibliothèques :
# kotlinx-serialization, OkHttp, Coil, Compose et dev.jdtech.mpv:libmpv embarquent les leurs).
# Vérifiées par scripts/check-apk-r8.sh sur l'APK produit.

# libmpv : le code natif (libplayer.so / libmpv.so) appelle MPVLib par JNI (event, eventProperty…, nativeCreate avec
# l'instance) en cherchant classes et méthodes par leur nom. L'AAR ne garde que MPVLib elle-même : on garde aussi ses
# classes imbriquées (observateurs, constantes), qui sont minuscules.
-keep class dev.jdtech.mpv.** { *; }

# kotlinx-serialization : les règles livrées par la bibliothèque gardent compagnons et serializer() des classes
# @Serializable du domaine (app.laststream.core) ; check-apk-r8.sh vérifie que les $$serializer sont dans l'APK.

# JNA n'est utilisé que sur bureau (lecteur libmpv par JNA) : absent de l'APK, aucune règle ici. Le paquet de bureau
# n'est pas réduit (ProGuard coupé dans desktopApp/build.gradle.kts).

# Classes de la JVM de bureau référencées par Ktor (détection du débogueur) : absentes d'Android, jamais appelées.
-dontwarn java.lang.management.**
-dontwarn org.slf4j.**

# ONNX Runtime (« Qui est à l'écran ? ») : sa bibliothèque JNI crée et lit ses classes Java par leur nom (tenseurs, sessions,
# résultats). Télémétrie coupée : son ContentProvider est retiré du manifeste, ses classes ne sont jamais appelées.
-keep class ai.onnxruntime.** { *; }
-dontwarn ai.onnxruntime.**

# Poids du code (budget `android.apk.dexBytes`) : classes renommées rangées dans un seul paquet, et contrôles de nullité
# des paramètres retirés (ajoutés par Kotlin pour les appelants Java, il n'y en a pas ici). `!!` reste contrôlé.
-repackageclasses
-assumenosideeffects class kotlin.jvm.internal.Intrinsics {
    public static void checkNotNullParameter(java.lang.Object, java.lang.String);
    public static void checkNotNullExpressionValue(java.lang.Object, java.lang.String);
}
