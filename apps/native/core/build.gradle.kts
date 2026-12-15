plugins {
    alias(libs.plugins.kotlinMultiplatform)
    alias(libs.plugins.kotlinSerialization)
    alias(libs.plugins.androidKmpLibrary)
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

// --- Concept 9 : tests de mutation (Pitest, outillé à la main : aucun plugin Gradle compatible Kotlin Multiplatform) ---
val pitest: Configuration by configurations.creating {
    isCanBeConsumed = false
}

dependencies {
    pitest(libs.pitest.command.line)
}

/**
 * Mutation de la cible desktop (classes de app.laststream.core.model/i18n/sources) avec les tests desktop.
 * `-PpitestTargets=app.laststream.core.sources.StreamMapper,...` ne mute que ces classes (usage PR).
 * Rapports XML + HTML dans core/build/reports/pitest/.
 */
tasks.register<JavaExec>("pitestDesktop") {
    group = "verification"
    description = "Tests de mutation Pitest sur les paquets purs de :core (model, i18n, sources)"
    val desktop = kotlin.targets.getByName("desktop")
    val mainOut = desktop.compilations.getByName("main").output.classesDirs
    val testTask = tasks.named<Test>("desktopTest")
    dependsOn("desktopTestClasses")
    classpath = pitest
    mainClass.set("org.pitest.mutationtest.commandline.MutationCoverageReport")
    val reportDir = layout.buildDirectory.dir("reports/pitest")
    val sourceDir = layout.projectDirectory.dir("src/commonMain/kotlin")
    val targets = providers.gradleProperty("pitestTargets")
    doFirst {
        val mainDirs = mainOut.files
        // Classpath du test sans le JAR du module lui-même : Pitest mute les classes du dossier compilé.
        val cp = (mainDirs + testTask.get().classpath.files.filterNot { it.name.startsWith("core-desktop") })
            .joinToString(",") { it.absolutePath }
        val defaultTargets = "app.laststream.core.model.*,app.laststream.core.i18n.*,app.laststream.core.sources.*"
        val targetClasses = targets.orNull?.takeIf { it.isNotBlank() } ?: defaultTargets
        reportDir.get().asFile.mkdirs()
        args(
            "--reportDir", reportDir.get().asFile.absolutePath,
            "--targetClasses", targetClasses,
            "--targetTests", "app.laststream.core.*",
            "--sourceDirs", sourceDir.asFile.absolutePath,
            "--classPath", cp,
            "--mutableCodePaths", mainDirs.joinToString(",") { it.absolutePath },
            "--outputFormats", "XML,HTML",
            "--mutators", "DEFAULTS",
            "--threads", "2",
            "--timeoutConst", "10000",
            "--timeoutFactor", "1.25",
            "--timestampedReports", "false",
            "--useClasspathJar", "true",
            "--failWhenNoMutations", "false",
            "--jvmArgs", "-Xmx512m",
        )
    }
}
