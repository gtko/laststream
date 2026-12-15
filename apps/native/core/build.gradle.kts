plugins {
    alias(libs.plugins.kotlinMultiplatform)
    alias(libs.plugins.kotlinSerialization)
    alias(libs.plugins.androidKmpLibrary)
    // Concept 7 : couverture (rapport XML lu par scripts/arch/native-diff-coverage.mjs).
    alias(libs.plugins.kover)
}

kotlin {
    jvmToolchain(21)
    android {
        namespace = "app.laststream.core"
        compileSdk { version = release(37) { minorApiLevel = 1 } }
        minSdk = 26
    }
    jvm("desktop")

    sourceSets {
        commonMain.dependencies {
            api(libs.kotlinx.coroutines.core)
            api(libs.kotlinx.serialization.json)
            api(libs.ktor.client.core)
            implementation(libs.ktor.client.content.negotiation)
            implementation(libs.ktor.client.websockets)
            implementation(libs.ktor.serialization.kotlinx.json)
        }
        commonTest.dependencies {
            implementation(kotlin("test"))
            implementation(libs.kotlinx.coroutines.test)
            implementation(libs.ktor.client.mock)
            // Concept 9 : tests de propriétés (graine fixe : déterministes).
            implementation(libs.kotest.property)
        }
        androidMain.dependencies {
            implementation(libs.ktor.client.okhttp)
        }
        getByName("desktopMain").dependencies {
            implementation(libs.ktor.client.okhttp)
        }
    }
}

// Concept 3 : le test de dérive des DTO relit les types TypeScript de l'app web (apps/web/src/data/userApi.ts).
tasks.withType<Test>().configureEach {
    val repoRoot = rootProject.file("../..")
    systemProperty("laststream.repo.root", repoRoot.absolutePath)
    inputs.file(File(repoRoot, "apps/web/src/data/userApi.ts")).withPathSensitivity(PathSensitivity.RELATIVE)
}
