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
            implementation(libs.kotlinx.coroutines.test)
            // Concept 9 : tests de propriétés (graine fixe : déterministes).
            implementation(libs.kotest.property)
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
        getByName("desktopTest").dependencies {
            // Test de fumée : vraie fenêtre Compose (Skiko natif de la machine) et capture d'écran.
            implementation(compose.desktop.currentOs)
        }
    }
}

// Tests du lecteur bureau. Le test de fumée (MpvSmokeTest) a besoin de libmpv, ffmpeg et d'un écran (Xvfb en CI) ; il
// se signale « ignoré » sans eux, sauf si -Plaststream.mpv.smoke=required le rend obligatoire.
tasks.named<Test>("desktopTest") {
    providers.gradleProperty("laststream.mpv.smoke").orNull?.let { systemProperty("laststream.mpv.smoke", it) }
    // Xvfb n'a pas de GPU : Skiko y retombe de toute façon sur le rendu logiciel. Le demander d'emblée évite qu'il essaie
    // GLX sur l'écran d'AWT, ce qui pouvait bloquer la sortie de la JVM de test (fini de libGLX contre le verrou X d'AWT).
    systemProperty("skiko.renderApi", "SOFTWARE")
    // Pas de téléchargement de yt-dlp pendant les tests (YtDlpProvision).
    systemProperty("laststream.ytdlp.provision", "off")
    systemProperty("laststream.test.out", layout.buildDirectory.dir("mpv-smoke").get().asFile.absolutePath)
    testLogging {
        events("passed", "skipped", "failed")
        showStandardStreams = true
    }
}
