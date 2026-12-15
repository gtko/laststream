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
    packaging { jniLibs.pickFirsts += "**/libc++_shared.so" }
}

kotlin { jvmToolchain(21) }

dependencies {
    implementation(project(":ui"))
    implementation(libs.androidx.activity.compose)
    implementation(libs.kotlinx.coroutines.android)
}
