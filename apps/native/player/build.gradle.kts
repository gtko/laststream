plugins {
    alias(libs.plugins.kotlinMultiplatform)
    alias(libs.plugins.composeCompiler)
    alias(libs.plugins.composeMultiplatform)
    alias(libs.plugins.androidKmpLibrary)
    // Concept 7 : couverture (rapport XML lu par scripts/arch/native-diff-coverage.mjs).
    alias(libs.plugins.kover)
}

// JNA pour le bureau : le jar officiel moins ses bibliothèques natives de systèmes que l'app ne vise pas (AIX, Solaris, BSD,
// Linux hors x64 et arm64…), plus d'un mégaoctet dans chaque installeur.
val jnaFull: Configuration by configurations.creating {
    isCanBeConsumed = false
    isTransitive = false
}
dependencies { jnaFull(libs.jna) }
val jnaTargets = listOf("win32-x86-64", "win32-aarch64", "linux-x86-64", "linux-aarch64", "darwin-x86-64", "darwin-aarch64")
val jnaSlimJar = tasks.register<Jar>("jnaSlimJar") {
    archiveFileName.set("jna-${libs.versions.jna.get()}-allege.jar")
    destinationDirectory.set(layout.buildDirectory.dir("jna"))
    val kept = jnaTargets
    from({ zipTree(jnaFull.singleFile) }) {
        exclude { file ->
            file.name.contains("jnidispatch") && kept.none { file.path.startsWith("com/sun/jna/$it/") }
        }
        exclude("META-INF/MANIFEST.MF")
    }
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
            implementation(files(jnaSlimJar))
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
    systemProperty("laststream.test.out", layout.buildDirectory.dir("mpv-smoke").get().asFile.absolutePath)
    testLogging {
        events("passed", "skipped", "failed")
        showStandardStreams = true
    }
}
