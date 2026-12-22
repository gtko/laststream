plugins {
    alias(libs.plugins.androidApplication)
    alias(libs.plugins.composeCompiler)
}

android {
    namespace = "app.laststream.android"
    compileSdk { version = release(37) { minorApiLevel = 1 } }
    defaultConfig {
        // Même identifiant que l'app actuelle : la nouvelle app la remplace comme une mise à jour.
        applicationId = "com.laststream.app"
        minSdk = 26
        targetSdk = 36
        // Release : -PlsVersionCode=AAAAMMJJNN -PlsVersionName=X.Y.Z, même numérotation que l'app actuelle (Android refuse un
        // numéro plus petit que celui déjà installé).
        versionCode = (findProperty("lsVersionCode") as String?)?.toInt() ?: 1
        versionName = (findProperty("lsVersionName") as String?) ?: "2.0.0-native"
        // Box et téléphones ARM seulement : pas de bibliothèques x86 (APK deux fois plus léger).
        ndk { abiFilters += listOf("arm64-v8a", "armeabi-v7a") }
    }
    // Clé de signature (-PlsKeystore=chemin) : même schéma que l'app actuelle (apps/tauri), pour que l'APK natif
    // s'installe par-dessus. En CI : la clé de test fixe apps/tauri/ci/ci-test.keystore.
    val lsKeystore = findProperty("lsKeystore") as String?
    signingConfigs {
        create("publish") {
            if (lsKeystore != null) {
                storeFile = file(lsKeystore)
                storePassword = "android"
                keyAlias = "androiddebugkey"
                keyPassword = "android"
            }
        }
    }
    buildTypes {
        getByName("debug") { if (lsKeystore != null) signingConfig = signingConfigs.getByName("publish") }
        // APK publié : R8 (réduction, optimisation, renommage) et retrait des ressources inutilisées, règles dans
        // proguard-rules.pro. Taille suivie par le job `perf` (config/perf-budget.json) ; démarrage vérifié par
        // scripts/check-apk-r8.sh (classes appelées par le code natif ou par réflexion, profil de référence présent).
        getByName("release") {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            // Sans clé de publication (développement, CI de mesure) : clé de débogage, APK installable quand même.
            signingConfig = signingConfigs.getByName(if (lsKeystore != null) "publish" else "debug")
        }
    }
    // Tests Robolectric (src/test) : l'activité démarre réellement, ressources Android comprises.
    testOptions { unitTests.isIncludeAndroidResources = true }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    buildFeatures { compose = true }
    // Bibliothèques natives stockées alignées et non compressées dans l'APK : pas d'extraction sur le stockage limité des box.
    // libc++_shared.so : une seule copie, celle de libmpv, posée dans les jniLibs du module (prioritaires sur celles des
    // dépendances, voir extractMpvCxx plus bas). Vérifié par scripts/check-apk-natives.sh.
    packaging {
        jniLibs.useLegacyPackaging = false
        jniLibs.pickFirsts += "**/libc++_shared.so"
        // ONNX Runtime (« Qui est à l'écran ? ») : libonnxruntime.so (26 à 36 Mo par ABI) n'est pas dans l'APK, elle est
        // téléchargée au premier usage (core/data/FaceRuntime.android.kt). Seule sa bibliothèque JNI (0,1 Mo) reste.
        jniLibs.excludes += "**/libonnxruntime.so"
    }
}

kotlin { jvmToolchain(21) }

// libc++_shared.so de libmpv : libmpv.so ne se charge qu'avec celle-ci (std::from_chars / std::to_chars d'un NDK récent).
// Toute autre dépendance native qui livrerait sa propre copie (plus ancienne) ne doit pas passer devant : on extrait celle
// de l'AAR libmpv dans les jniLibs du module, qui l'emportent sur celles des dépendances.
val mpvCxx: Configuration = configurations.create("mpvCxx") {
    isCanBeConsumed = false
    isTransitive = false
}
val mpvCxxDir = layout.buildDirectory.dir("generated/mpv-cxx/jniLibs")
val extractMpvCxx = tasks.register<Sync>("extractMpvCxx") {
    from(zipTree(mpvCxx.singleFile)) {
        include("jni/*/libc++_shared.so")
        eachFile { path = path.removePrefix("jni/") }
    }
    includeEmptyDirs = false
    into(mpvCxxDir)
}
android.sourceSets.getByName("main").jniLibs.directories += mpvCxxDir.get().asFile.path
tasks.matching { it.name.startsWith("merge") && (it.name.endsWith("JniLibFolders") || it.name.endsWith("NativeLibs")) }
    .configureEach { dependsOn(extractMpvCxx) }

dependencies {
    mpvCxx(libs.libmpv.android) { artifact { type = "aar" } }
    implementation(project(":ui"))
    implementation(libs.androidx.activity.compose)
    implementation(libs.kotlinx.coroutines.android)
    // Installe le profil de référence (src/main/baseline-prof.txt + profils des bibliothèques Compose) hors Play Store.
    implementation(libs.androidx.profileinstaller)
    testImplementation(libs.robolectric)
    testImplementation(libs.junit)
}
