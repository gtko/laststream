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

val lsVersionCode = (findProperty("lsVersionCode") as String?)?.toInt()
    ?: tauriProperties.getProperty("tauri.android.versionCode", "1").toInt()
val lsVersionName = (findProperty("lsVersionName") as String?)
    ?: tauriProperties.getProperty("tauri.android.versionName", "1.0")
val lsKeystore = findProperty("lsKeystore") as String?
val lsStore = (findProperty("lsStore") as String?)?.trim()?.lowercase()?.takeIf { it.isNotEmpty() } ?: "direct"
val lsPlay = lsStore == "play"
val lsWebDebug = (findProperty("lsWebDebug") as String?)?.trim() == "true"
val lsUploadKeystore = findProperty("lsUploadKeystore") as String?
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
    androidResources { noCompress += "gz" }
    if (lsPlay) {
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
            signingConfig = signingConfigs.getByName(
                when {
                    lsPlay && lsUploadKeystore != null -> "playUpload"
                    lsKeystore != null -> "publish"
                    else -> "debug"
                }
            )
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
    implementation("com.google.firebase:firebase-messaging:26.0.2")
    implementation("dev.jdtech.mpv:libmpv:$mpvVersion")
    implementation("com.google.android.play:app-update:2.1.0")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
    androidTestImplementation("androidx.test.ext:junit:1.1.4")
    androidTestImplementation("androidx.test.espresso:espresso-core:3.5.0")
}

apply(from = file("tauri.build.gradle.kts"))
