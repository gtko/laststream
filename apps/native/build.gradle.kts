plugins {
    alias(libs.plugins.kotlinMultiplatform) apply false
    alias(libs.plugins.kotlinSerialization) apply false
    alias(libs.plugins.composeCompiler) apply false
    alias(libs.plugins.composeMultiplatform) apply false
    alias(libs.plugins.androidApplication) apply false
    alias(libs.plugins.androidKmpLibrary) apply false
    alias(libs.plugins.kotlinJvm) apply false
    alias(libs.plugins.detekt) apply false
    alias(libs.plugins.kover) apply false
}

// Concept 2 (SOLID) : detekt, règles de taille et de complexité seulement (config/detekt.yml). Il ne fait pas échouer
// le build lui-même : son rapport est comparé aux plafonds gelés de config/baselines.json par :arch:test.
subprojects {
    if (name == "arch") return@subprojects
    apply(plugin = "dev.detekt")
    extensions.configure<dev.detekt.gradle.extensions.DetektExtension> {
        config.setFrom(rootProject.file("config/detekt.yml"))
        buildUponDefaultConfig = true
        ignoreFailures = true
        basePath.set(rootProject.layout.projectDirectory)
        source.setFrom(
            listOf("commonMain", "desktopMain", "androidMain", "jvmMain", "main")
                .map { file("src/$it/kotlin") }
                .filter { it.exists() },
        )
    }
    tasks.withType<dev.detekt.gradle.Detekt>().configureEach {
        reports {
            checkstyle.required.set(true)
            html.required.set(false)
            sarif.required.set(false)
            markdown.required.set(false)
        }
    }
}

// Concept 9 : tests de mutation (Pitest, ligne de commande) sur la logique pure, côté JVM bureau. Les classes visées par
// défaut sont celles du cœur pur ; scripts/arch/native-mutation-pr.mjs passe -Ppitest.targetClasses=… (fichiers modifiés
// par la PR) et compare le score de chaque fichier à son plancher (« mutation-score-floors » de config/baselines.json).
val pitestDefaults = mapOf(
    "core" to listOf(
        "app.laststream.core.tmdb.*", "app.laststream.core.sources.*", "app.laststream.core.api.JsonExtKt",
        "app.laststream.core.data.ProfileMapperKt",
    ),
    "player" to listOf(
        "app.laststream.player.mpv.MpvOptions*", "app.laststream.player.mpv.MpvStep*", "app.laststream.player.mpv.TrackSelection*",
        "app.laststream.player.mpv.Languages*", "app.laststream.player.mpv.StateReducer*", "app.laststream.player.mpv.VideoGeometry*",
    ),
)
subprojects {
    val defaults = pitestDefaults[name] ?: return@subprojects
    val pitestTool = configurations.create("pitestTool")
    dependencies.add(pitestTool.name, rootProject.libs.pitest.command.line)
    plugins.withId("org.jetbrains.kotlin.multiplatform") {
        val desktop = extensions.getByType<org.jetbrains.kotlin.gradle.dsl.KotlinMultiplatformExtension>().jvm("desktop")
        val main = desktop.compilations.getByName("main")
        val test = desktop.compilations.getByName("test")
        tasks.register<JavaExec>("pitest") {
            group = "verification"
            description = "Tests de mutation (Pitest) de la logique pure, bureau JVM."
            classpath = pitestTool + test.output.allOutputs + main.output.allOutputs + test.runtimeDependencyFiles
            mainClass.set("org.pitest.mutationtest.commandline.MutationCoverageReport")
            val targets = providers.gradleProperty("pitest.targetClasses").orElse(defaults.joinToString(","))
            val reportDir = layout.buildDirectory.dir("reports/pitest")
            val sources = listOf("commonMain", "desktopMain").map { file("src/$it/kotlin") }.filter { it.exists() }
            outputs.dir(reportDir)
            outputs.upToDateWhen { false }
            argumentProviders += CommandLineArgumentProvider {
                listOf(
                    "--reportDir", reportDir.get().asFile.path,
                    "--targetClasses", targets.get(),
                    "--targetTests", "app.laststream.*",
                    // Tests qui ont besoin de libmpv et d'un écran : hors mutation (le lecteur réel n'est pas visé).
                    "--excludedTestClasses", "app.laststream.player.mpv.MpvSmokeTest,app.laststream.player.mpv.DesktopPlayerEngineContractTest",
                    "--excludedClasses", "*\$\$serializer,*\$Companion",
                    "--avoidCallsTo", "kotlin.jvm.internal,kotlinx.coroutines.DebugKt",
                    "--sourceDirs", sources.joinToString(",") { it.path },
                    "--mutableCodePaths", main.output.classesDirs.joinToString(",") { it.path },
                    "--outputFormats", "XML,HTML",
                    "--timestampedReports", "false",
                    "--threads", "2",
                )
            }
        }
    }
}
