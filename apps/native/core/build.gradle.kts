plugins {
    alias(libs.plugins.kotlinMultiplatform)
    alias(libs.plugins.kotlinSerialization)
    alias(libs.plugins.androidKmpLibrary)
    // Concept 7 : couverture (rapport XML lu par scripts/arch/native-diff-coverage.mjs).
    alias(libs.plugins.kover)
}

// ONNX Runtime pour le bureau : le jar officiel moins `ai/onnxruntime/native/**` (voir desktopMain plus bas).
val ortFull: Configuration by configurations.creating {
    isCanBeConsumed = false
    isTransitive = false
}
dependencies { ortFull(libs.onnxruntime) }
val ortClassesJar = tasks.register<Jar>("ortClassesJar") {
    archiveFileName.set("onnxruntime-classes-${libs.versions.onnxruntime.get()}.jar")
    destinationDirectory.set(layout.buildDirectory.dir("ort"))
    from({ zipTree(ortFull.singleFile) }) {
        exclude("ai/onnxruntime/native/**")
        exclude("META-INF/*.SF", "META-INF/*.RSA", "META-INF/*.DSA")
    }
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
            // Classes Java d'ONNX Runtime et petite bibliothèque JNI ; libonnxruntime.so est retirée de l'APK
            // (androidApp/build.gradle.kts) et téléchargée au premier usage (data/FaceRuntime.android.kt).
            implementation(libs.onnxruntime.android)
        }
        getByName("desktopMain").dependencies {
            implementation(libs.ktor.client.okhttp)
            // Classes Java d'ONNX Runtime sans ses bibliothèques natives (55 Mo pour toutes les plateformes) : celle de la
            // machine est téléchargée au premier usage (data/FaceRuntime.desktop.kt).
            implementation(files(ortClassesJar))
        }
        getByName("desktopTest").dependencies {
            // Jar complet (bibliothèques natives comprises) : le test d'intégration de la reconnaissance n'a rien à télécharger.
            implementation(libs.onnxruntime)
        }
    }
}

// Concept 3 : le test de dérive des DTO relit les types TypeScript de l'app web (apps/web/src/data/userApi.ts).
tasks.withType<Test>().configureEach {
    val repoRoot = rootProject.file("../..")
    systemProperty("laststream.repo.root", repoRoot.absolutePath)
    inputs.file(File(repoRoot, "apps/web/src/data/userApi.ts")).withPathSensitivity(PathSensitivity.RELATIVE)
}
