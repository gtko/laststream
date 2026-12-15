plugins {
    alias(libs.plugins.kotlinMultiplatform)
    alias(libs.plugins.composeCompiler)
    alias(libs.plugins.composeMultiplatform)
    alias(libs.plugins.androidKmpLibrary)
}

kotlin {
    jvmToolchain(21)
    android {
        namespace = "app.laststream.player"
        compileSdk { version = release(37) { minorApiLevel = 1 } }
        minSdk = 26
        // Tests hôte (JVM, sans appareil) de la logique pure du lecteur Android : src/androidHostTest.
        withHostTest { isReturnDefaultValues = true }
    }
    jvm("desktop")

    sourceSets {
        commonMain.dependencies {
            api(project(":core"))
            implementation(compose.runtime)
            implementation(compose.foundation)
            implementation(compose.ui)
        }
        commonTest.dependencies {
            implementation(kotlin("test"))
        }
        androidMain.dependencies {
            implementation(libs.libmpv.android)
        }
        getByName("androidHostTest").dependencies {
            implementation(kotlin("test"))
            implementation(kotlin("test-junit"))
        }
        getByName("desktopMain").dependencies {
            implementation(libs.jna)
        }
    }
}
