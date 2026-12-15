plugins {
    alias(libs.plugins.kotlinMultiplatform)
    alias(libs.plugins.composeCompiler)
    alias(libs.plugins.composeMultiplatform)
    alias(libs.plugins.androidKmpLibrary)
}

kotlin {
    jvmToolchain(21)
    android {
        namespace = "app.laststream.ui"
        compileSdk { version = release(37) { minorApiLevel = 1 } }
        minSdk = 26
        androidResources { enable = true }
    }
    jvm("desktop")

    sourceSets {
        commonMain.dependencies {
            api(project(":core"))
            api(project(":player"))
            api(compose.runtime)
            api(compose.foundation)
            api(compose.ui)
            api(compose.animation)
            implementation(compose.components.resources)
            implementation(libs.coil.compose)
            implementation(libs.coil.network.ktor)
        }
        commonTest.dependencies {
            implementation(kotlin("test"))
        }
    }
}
