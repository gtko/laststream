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
