package app.laststream.arch

import kotlin.test.Test

/**
 * Concept 4 — Hexagonal (ports et adaptateurs) : le domaine (core.model, core.repo, et la logique pure du concept 5)
 * n'importe ni Ktor, ni Android, ni Compose, ni JNA, ni java.io/java.net, ni les adaptateurs (core.api client HTTP,
 * core.data, core.settings). Les adaptateurs (core.api, core.data, core.settings, implémentations du lecteur, fichiers
 * `*.android.kt` / `*.desktop.kt`) sont branchés à la racine (AppGraphFactory, points d'entrée).
 */
class Concept4HexagonalTest {
    private val forbidden = listOf(
        "io.ktor", "okhttp3", "android.", "androidx.", "org.jetbrains.compose", "com.sun.jna", "dev.jdtech.mpv",
        "java.io", "java.net", "java.nio", "javax.",
        "app.laststream.core.data", "app.laststream.core.settings", "app.laststream.core.demo",
        "app.laststream.core.api.ApiClient", "app.laststream.core.api.HttpEngine", "app.laststream.core.api.SessionStore",
        "app.laststream.core.api.ResponseCache",
    )

    /** Ports du domaine : modèles et interfaces des dépôts, en plus des fichiers du cœur pur. */
    private fun isDomain(src: Source) =
        src.pkg == "app.laststream.core.model" || src.pkg == "app.laststream.core.repo" || PureCore.contains(src)

    @Test
    fun `concept 4 (hexagonal) - le domaine n'importe aucun adaptateur ni framework`() {
        val violations = Sources.main.filter(::isDomain).flatMap { src ->
            src.imports.filter { imp -> forbidden.any { imp.startsWith(it) } }.map { "${src.path} :: $it" }
        }
        Baselines.list("native-hexa-domain-imports", "Imports d'adaptateurs ou de frameworks dans le domaine", violations)
    }

    @Test
    fun `concept 4 (hexagonal) - le client HTTP reste dans les adaptateurs de core`() {
        val adapters = setOf("app.laststream.core.api", "app.laststream.core.data")
        // AppGraphFactory est la racine de composition : elle branche le moteur HTTP de la plateforme sur les adaptateurs.
        val violations = Sources.main.filter { it.pkg !in adapters && it.module in setOf("core", "player", "ui") && !it.path.endsWith("/core/AppGraphFactory.kt") }.flatMap { src ->
            src.imports.filter { it.startsWith("io.ktor.client") || it.startsWith("okhttp3") }.map { "${src.path} :: $it" }
        }
        Baselines.list("native-hexa-http-outside-adapters", "Client HTTP hors des adaptateurs (core.api, core.data)", violations)
    }
}
