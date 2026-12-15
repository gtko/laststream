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
        versionCode = 1
        versionName = "2.0.0-native"
    }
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
}
