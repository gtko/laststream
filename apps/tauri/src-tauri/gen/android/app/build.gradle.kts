import java.util.Properties
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("rust")
}

val tauriProperties = Properties().apply {
    val propFile = file("tauri.properties")
    if (propFile.exists()) {
        propFile.inputStream().use { load(it) }
    }
}

// Plugins natifs (mpv, téléchargements, mise à jour, écran : src/main/java/com/laststream/app/{mpv,
// downloads,update,display}) ; l'API `com.getcapacitor` qu'ils utilisent est recréée
// dans src/main/java/com/getcapacitor.

// Version : -PlsVersionCode / -PlsVersionName (CI, même schéma AAAAMMJJNN que l'app Capacitor : la mise à jour en un tap
// compare ce numéro), sinon celle de tauri.conf.json.
val lsVersionCode = (findProperty("lsVersionCode") as String?)?.toInt()
    ?: tauriProperties.getProperty("tauri.android.versionCode", "1").toInt()
val lsVersionName = (findProperty("lsVersionName") as String?)
    ?: tauriProperties.getProperty("tauri.android.versionName", "1.0")
// Clé de signature stable (-PlsKeystore=chemin, release CI) : la même que l'app Capacitor, sinon Android refuse la mise à
// jour (« Application non installée »). Le keystore est un debug.keystore (mots de passe et alias standard).
val lsKeystore = findProperty("lsKeystore") as String?
// Version Google Play (-PlsStore=play, job android-play de la release) : AAB signé avec la clé d'importation Play
// (-PlsUploadKeystore, mots de passe et alias en -PlsUploadStorePassword / -PlsUploadKeyAlias / -PlsUploadKeyPassword ; Google
// re-signe avec la clé de l'app), sans mise à jour intégrée (src/play/AndroidManifest.xml retire REQUEST_INSTALL_PACKAGES,
// AppUpdatePlugin n'est pas branché, PlayUpdatePlugin propose la mise à jour du Play Store) ; la WebView s'annonce « LaststreamStore/play » (interface sans achat ni mise à jour).
val lsStore = (findProperty("lsStore") as String?)?.trim()?.lowercase()?.takeIf { it.isNotEmpty() } ?: "direct"
val lsPlay = lsStore == "play"
// APK de test de la CI (-PlsWebDebug=true, tauri-ci.yml) : WebView inspectable (chrome://inspect, adb forward) pour la recette
// sur appareil. Jamais dans les APK et AAB de release.
val lsWebDebug = (findProperty("lsWebDebug") as String?)?.trim() == "true"
val lsUploadKeystore = findProperty("lsUploadKeystore") as String?
// Modèle de floutage embarqué (LAST-1736) : -PlsModels=<dossier> contenant models/<nom> (scripts/fetch-models.sh, release
// CI), ajouté aux assets de l'APK et lu par la coque (src/models.rs). Sans lui, l'app télécharge le modèle à l'activation.
val lsModels = (findProperty("lsModels") as String?)?.let { file(it) }?.takeIf { it.isDirectory }

android {
    compileSdk = 36
    namespace = "com.laststream.app"
    defaultConfig {
        applicationId = "com.laststream.app"
        minSdk = 24
        targetSdk = 36
        versionCode = lsVersionCode
        versionName = lsVersionName
        buildConfigField("String", "LS_STORE", "\"$lsStore\"")
        buildConfigField("boolean", "LS_WEB_DEBUG", lsWebDebug.toString())
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }
    signingConfigs {
        create("publish") {
            if (lsKeystore != null) {
                storeFile = file(lsKeystore)
                storePassword = "android"
                keyAlias = "androiddebugkey"
                keyPassword = "android"
            }
        }
        create("playUpload") {
            if (lsUploadKeystore != null) {
                storeFile = file(lsUploadKeystore)
                storePassword = findProperty("lsUploadStorePassword") as String?
                keyAlias = findProperty("lsUploadKeyAlias") as String?
                keyPassword = findProperty("lsUploadKeyPassword") as String?
            }
        }
    }
    if (lsModels != null) sourceSets.getByName("main").assets.srcDir(lsModels)
    // Déjà compressé (gzip) : stocké tel quel dans l'APK.
    androidResources { noCompress += "gz" }
    if (lsPlay) {
        // Surcouche du manifeste pour la version Play seulement (l'APK direct garde la mise à jour en un tap).
        sourceSets.getByName("release").manifest.srcFile("src/play/AndroidManifest.xml")
    }
    buildTypes {
        getByName("debug") {
            isDebuggable = true
            isJniDebuggable = true
            isMinifyEnabled = false
            packaging {
                jniLibs.keepDebugSymbols.add("*/arm64-v8a/*.so")
                jniLibs.keepDebugSymbols.add("*/armeabi-v7a/*.so")
                jniLibs.keepDebugSymbols.add("*/x86/*.so")
                jniLibs.keepDebugSymbols.add("*/x86_64/*.so")
            }
        }
        getByName("release") {
            // Release CI : clé stable (lsKeystore). Build local sans propriété : clé de debug de la machine.
            signingConfig = signingConfigs.getByName(
                when {
                    lsPlay && lsUploadKeystore != null -> "playUpload"
                    lsKeystore != null -> "publish"
                    else -> "debug"
                }
            )
            // R8 activé en release : proguard-rules.pro conserve les plugins appelés par réflexion (@PluginMethod, @Command) et JNI libmpv.
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                *fileTree(".") {
                  include("**/*.pro")
                  exclude("build/**")
                }.files.toTypedArray()
            )
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    // Bibliothèques natives stockées alignées dans l'APK (pas d'extraction sur le stockage limité des box Android TV).
    // libmpv est désormais le seul lecteur natif Android (libVLC retiré) et fournit directement libc++_shared.so.
    packaging {
        jniLibs.useLegacyPackaging = false
        jniLibs.pickFirsts += "**/libc++_shared.so"
    }
    testOptions {
        unitTests.isReturnDefaultValues = true
    }
    buildFeatures {
        buildConfig = true
    }
}

kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_17
    }
}

rust {
    rootDirRel = "../../../"
}

val mpvVersion = "1.0.0"

dependencies {
    implementation("androidx.webkit:webkit:1.14.0")
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("androidx.activity:activity-ktx:1.10.1")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.lifecycle:lifecycle-process:2.10.0")
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.core:core-splashscreen:1.0.1")
    implementation("androidx.coordinatorlayout:coordinatorlayout:1.2.0")
    // Notifications push (LAST-1701) : FCM, initialisé à l'exécution avec les identifiants envoyés par le serveur
    // (push/PushSetup.kt) ; ni google-services.json ni plugin Gradle google-services.
    implementation("com.google.firebase:firebase-messaging:26.0.2")
    // Lecteur unifié (LAST-1755) : libmpv sous la page web, comme sur PC (GPL-3.0+, compatible avec l'AGPL du dépôt).
    implementation("dev.jdtech.mpv:libmpv:$mpvVersion")
    // Version Google Play : « Mise à jour disponible » par l'API officielle du Play Store (update/PlayUpdatePlugin.kt).
    implementation("com.google.android.play:app-update:2.1.0")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
    androidTestImplementation("androidx.test.ext:junit:1.1.4")
    androidTestImplementation("androidx.test.espresso:espresso-core:3.5.0")
}

apply(from = file("tauri.build.gradle.kts"))
