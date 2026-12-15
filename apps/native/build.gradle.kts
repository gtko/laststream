plugins {
    alias(libs.plugins.kotlinMultiplatform) apply false
    alias(libs.plugins.kotlinSerialization) apply false
    alias(libs.plugins.composeCompiler) apply false
    alias(libs.plugins.composeMultiplatform) apply false
    alias(libs.plugins.androidApplication) apply false
    alias(libs.plugins.androidKmpLibrary) apply false
    // Appliqué ici (pas en « apply false ») : la racine agrège les rapports via koverXmlReport.
    alias(libs.plugins.kover)
}

// Couverture agrégée des tests bureau (JVM) de :core, :player et :ui. Un seul `koverXmlReport` à la racine.
dependencies {
    kover(project(":core"))
    kover(project(":player"))
    kover(project(":ui"))
}

kover {
    reports {
        filters {
            excludes {
                classes(
                    "*ComposableSingletons*",
                    "*BuildConfig*",
                    "app.laststream.ui.resources.*",
                )
            }
        }
    }
}
