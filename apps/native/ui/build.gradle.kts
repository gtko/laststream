plugins {
    alias(libs.plugins.kotlinMultiplatform)
    alias(libs.plugins.composeCompiler)
    alias(libs.plugins.composeMultiplatform)
    alias(libs.plugins.androidKmpLibrary)
    // Concept 7 : couverture (rapport XML lu par scripts/arch/native-diff-coverage.mjs).
    alias(libs.plugins.kover)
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
        androidMain.dependencies {
            implementation(libs.androidx.activity.compose)
        }
        getByName("desktopMain").dependencies {
            implementation(libs.coil.svg)
        }
        // Tests bureau : rendu de la galerie du design system en PNG (build/gallery/).
        getByName("desktopTest").dependencies {
            implementation(compose.desktop.currentOs)
            @OptIn(org.jetbrains.compose.ExperimentalComposeLibrary::class)
            implementation(compose.uiTest)
            // Concept 9 : tests de propriétés (graine fixe : déterministes).
            implementation(libs.kotest.property)
            // Réglages synchronisés (envoi regroupé après 800 ms) : temps virtuel.
            implementation(libs.kotlinx.coroutines.test)
        }
    }
}

// Ressources Compose (polices Sora et Plus Jakarta Sans) : classe Res dans le package du design system.
compose.resources {
    publicResClass = false
    packageOfResClass = "app.laststream.ui.resources"
    generateResClass = always
}

// Les PNG de la galerie sont écrits à côté du module (lu par le test via cette propriété).
tasks.withType<Test>().configureEach {
    systemProperty("gallery.out", layout.buildDirectory.dir("gallery").get().asFile.absolutePath)
    // Captures des écrans de navigation (ScreenCaptureTest), à comparer à apps/web/tests/visual/.
    systemProperty("screens.out", layout.buildDirectory.dir("screens").get().asFile.absolutePath)
    systemProperty("gallery.art", rootProject.file("../site/guides-capture/posters").absolutePath)
    // Concept 10 : spécifications TLA+ relues par les tests de conformité (@spec).
    systemProperty("laststream.spec.dir", rootProject.file("spec").absolutePath)
    inputs.dir(rootProject.file("spec")).withPathSensitivity(PathSensitivity.RELATIVE)
    // Mesures de fluidité (perf/UiFluidityTest), lues par le job `perf` (docs/performance.md).
    systemProperty("perf.out", layout.buildDirectory.dir("perf").get().asFile.absolutePath)
    // Durée laissée à chaque test : le parcours de fluidité prend près d'une minute sur une machine lente, et le délai par
    // défaut de kotlinx-coroutines-test (1 min) l'emporte sur le `testTimeout` demandé par le test.
    systemProperty("kotlinx.coroutines.test.default_timeout", "300s")
    providers.gradleProperty("perf.trace").orNull?.let { systemProperty("perf.trace", it) }
}

// Chaque classe de test dans sa propre JVM : le chargeur d'images Coil est un singleton de processus, que la coque
// configure une seule fois au démarrage de l'app ; partagé entre classes de test, il serait déjà figé.
tasks.withType<Test>().configureEach {
    forkEvery = 1
    maxHeapSize = "1024m"
    // Classes en parallèle à la demande (-Pui.forks=3) : les mesures de fluidité restent seules sur la machine par défaut.
    maxParallelForks = providers.gradleProperty("ui.forks").orNull?.toInt() ?: 1
}
