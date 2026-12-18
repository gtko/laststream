package app.laststream.core.model

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/** Application source prise en charge par l'assistant de migration (réf. `data/migration/types.ts`). */
enum class MigrationSource { Stremio, Plex, Simkl, Nuvio }

/** Catégorie d'élément importable (réf. `ui/migration.ts` `CATS`). */
enum class MigrationCategory { Library, Watchlist, Favorites, Watched, Progress }

/** Élément extrait d'une source de migration avant import. */
data class MigrationEntry(
    val title: String,
    val externalId: String,
    val mediaType: String,
    val category: MigrationCategory,
    val progressPct: Int? = null,
    val skipReason: String? = null,
)

/** Paquet analysé depuis un fichier ou export de [source]. */
data class MigrationBundle(
    val source: MigrationSource,
    val entries: List<MigrationEntry>,
    val notes: List<String> = emptyList(),
)

/** Rapport détaillé produit à l'issue d'un import (réf. `data/migration/runner.ts`). */
data class MigrationReport(
    val source: MigrationSource,
    val total: Int,
    val imported: Int,
    val skipped: Int,
    val failed: Int,
    val byCategory: Map<MigrationCategory, Int>,
    val skippedDetails: List<String>,
)

/**
 * Logique pure d'analyse et d'import de migration (Stremio, Plex, Simkl, Nuvio).
 * Sans effet de bord ni réseau : tout est déterministe et testable unitairement.
 */
object MigrationLogic {
    private val json = Json { ignoreUnknownKeys = true; isLenient = true }

    /** Analyse un export JSON ou CSV selon [source]. */
    fun parse(source: MigrationSource, raw: String): MigrationBundle {
        val text = raw.trim()
        if (text.isEmpty()) return MigrationBundle(source, emptyList(), listOf("Fichier vide."))
        return when (source) {
            MigrationSource.Stremio -> parseStremio(text)
            MigrationSource.Plex -> parsePlex(text)
            MigrationSource.Simkl -> parseSimkl(text)
            MigrationSource.Nuvio -> parseNuvio(text)
        }
    }

    /** Filtre les éléments utilisables (non ignorés) correspondant aux catégories cochées. */
    fun filterUsable(bundle: MigrationBundle, categories: Set<MigrationCategory>): List<MigrationEntry> =
        bundle.entries.filter { it.skipReason == null && it.category in categories }

    /** Compte les éléments utilisables par catégorie. */
    fun categoryCounts(bundle: MigrationBundle): Map<MigrationCategory, Int> =
        MigrationCategory.entries.associateWith { cat -> bundle.entries.count { it.skipReason == null && it.category == cat } }

    /** Exécute l'import déterministe et produit un rapport détaillé. */
    fun runImport(
        bundle: MigrationBundle,
        categories: Set<MigrationCategory>,
        existingIds: Set<String> = emptySet(),
    ): MigrationReport {
        val counts = mutableMapOf<MigrationCategory, Int>()
        val skippedDetails = mutableListOf<String>()
        val seen = existingIds.toMutableSet()
        var imported = 0
        var skipped = 0
        var failed = 0

        for (entry in bundle.entries) {
            when {
                entry.skipReason != null -> {
                    skipped++
                    skippedDetails += "${entry.title.ifBlank { entry.externalId }} : ${entry.skipReason}"
                }
                entry.category !in categories -> Unit
                entry.externalId.isBlank() -> {
                    failed++
                    skippedDetails += "${entry.title.ifBlank { "?" }} : identifiant manquant"
                }
                entry.externalId in seen -> {
                    skipped++
                    skippedDetails += "${entry.title} : déjà présent"
                }
                else -> {
                    seen += entry.externalId
                    imported++
                    counts[entry.category] = (counts[entry.category] ?: 0) + 1
                }
            }
        }
        return MigrationReport(
            source = bundle.source,
            total = imported + skipped + failed,
            imported = imported,
            skipped = skipped,
            failed = failed,
            byCategory = counts.toMap(),
            skippedDetails = skippedDetails,
        )
    }

    /** Exemple réaliste prêt à tester pour chaque source. */
    fun samplePayload(source: MigrationSource): String = when (source) {
        MigrationSource.Stremio -> """[{"_id":"tt1375666","name":"Inception","type":"movie","state":{"timesWatched":1}},{"_id":"tt0944947","name":"Game of Thrones","type":"series","state":{"timeOffset":1800,"duration":3600}},{"_id":"tt0133093","name":"The Matrix","type":"movie","removed":false}]"""
        MigrationSource.Plex -> """[{"ratingKey":"plex:101","title":"Interstellar","type":"movie","viewCount":1},{"ratingKey":"plex:102","title":"Dark","type":"show","viewCount":2}]"""
        MigrationSource.Simkl -> """Title,Type,Status,IMDb
Spirited Away,anime,completed,tt0245429
Dune: Part Two,movie,plantowatch,tt15239678
Severance,show,watching,tt11280740"""
        MigrationSource.Nuvio -> """{"library":[{"id":"tmdb:157336","title":"Interstellar","type":"movie"},{"id":"tmdb:1396","title":"Breaking Bad","type":"series","favorite":true}],"progress":[{"id":"tmdb:94997","title":"House of the Dragon","type":"series","progress":65}]}"""
    }

    private fun parseStremio(text: String): MigrationBundle {
        val el = runCatching { json.parseToJsonElement(text) }.getOrNull()
            ?: return MigrationBundle(MigrationSource.Stremio, emptyList(), listOf("JSON Stremio invalide."))
        val arr = (el as? JsonArray) ?: (el as? JsonObject)?.get("items") as? JsonArray
            ?: return MigrationBundle(MigrationSource.Stremio, emptyList(), listOf("Aucun élément Stremio trouvé."))
        val entries = arr.mapNotNull { it as? JsonObject }.map { obj ->
            val id = obj.str("_id")
            val name = obj.str("name").ifBlank { obj.str("title") }
            val type = obj.str("type").ifBlank { "movie" }
            val removed = obj.bool("removed")
            val state = obj["state"] as? JsonObject
            val watched = (state?.int("timesWatched") ?: 0) > 0
            val offset = state?.int("timeOffset") ?: 0
            val duration = state?.int("duration") ?: 0
            val pct = if (duration > 0 && offset > 0) ((offset * 100) / duration).coerceIn(1, 99) else null
            val cat = when {
                watched -> MigrationCategory.Watched
                pct != null -> MigrationCategory.Progress
                else -> MigrationCategory.Library
            }
            val skip = when {
                removed -> "retiré de Stremio"
                name.isBlank() -> "titre manquant"
                else -> null
            }
            MigrationEntry(name, id, type, cat, pct, skip)
        }
        return MigrationBundle(MigrationSource.Stremio, entries)
    }

    private fun parsePlex(text: String): MigrationBundle {
        val el = runCatching { json.parseToJsonElement(text) }.getOrNull()
            ?: return parseCsvLines(MigrationSource.Plex, text)
        val arr = (el as? JsonArray) ?: (el as? JsonObject)?.get("Metadata") as? JsonArray
            ?: return MigrationBundle(MigrationSource.Plex, emptyList(), listOf("Format Plex non reconnu."))
        val entries = arr.mapNotNull { it as? JsonObject }.map { obj ->
            val id = obj.str("ratingKey").ifBlank { obj.str("guid") }
            val title = obj.str("title")
            val type = obj.str("type").ifBlank { "movie" }
            val views = obj.int("viewCount") ?: 0
            val cat = if (views > 0) MigrationCategory.Watched else MigrationCategory.Library
            val skip = if (title.isBlank()) "titre manquant" else null
            MigrationEntry(title, id, type, cat, null, skip)
        }
        return MigrationBundle(MigrationSource.Plex, entries)
    }

    private fun parseSimkl(text: String): MigrationBundle {
        if (!text.startsWith("{") && !text.startsWith("[")) return parseCsvLines(MigrationSource.Simkl, text)
        val el = runCatching { json.parseToJsonElement(text) }.getOrNull()
            ?: return MigrationBundle(MigrationSource.Simkl, emptyList(), listOf("JSON Simkl invalide."))
        val arr = (el as? JsonArray) ?: (el as? JsonObject)?.let { obj ->
            JsonArray(
                listOf("movies", "shows", "anime").flatMap { key ->
                    (obj[key] as? JsonArray).orEmpty()
                },
            )
        } ?: return MigrationBundle(MigrationSource.Simkl, emptyList(), listOf("Aucun titre Simkl trouvé."))
        val entries = arr.mapNotNull { it as? JsonObject }.map { obj ->
            val title = obj.str("title").ifBlank { (obj["show"] as? JsonObject)?.str("title").orEmpty() }
            val id = obj.str("imdb").ifBlank { obj.str("id") }
            val type = obj.str("type").ifBlank { "movie" }
            val cat = simklCategory(obj.str("status"))
            MigrationEntry(title, id, type, cat, null, if (title.isBlank()) "titre manquant" else null)
        }
        return MigrationBundle(MigrationSource.Simkl, entries)
    }

    private fun parseNuvio(text: String): MigrationBundle {
        val obj = runCatching { json.parseToJsonElement(text) as? JsonObject }.getOrNull()
            ?: return MigrationBundle(MigrationSource.Nuvio, emptyList(), listOf("Sauvegarde Nuvio invalide."))
        val out = mutableListOf<MigrationEntry>()
        (obj["library"] as? JsonArray).orEmpty().mapNotNull { it as? JsonObject }.forEach { item ->
            val fav = item.bool("favorite")
            val title = item.str("title").ifBlank { item.str("name") }
            out += MigrationEntry(
                title = title,
                externalId = item.str("id"),
                mediaType = item.str("type").ifBlank { "movie" },
                category = if (fav) MigrationCategory.Favorites else MigrationCategory.Library,
                skipReason = if (title.isBlank()) "titre manquant" else null,
            )
        }
        (obj["progress"] as? JsonArray).orEmpty().mapNotNull { it as? JsonObject }.forEach { item ->
            val title = item.str("title").ifBlank { item.str("name") }
            out += MigrationEntry(
                title = title,
                externalId = item.str("id"),
                mediaType = item.str("type").ifBlank { "series" },
                category = MigrationCategory.Progress,
                progressPct = item.int("progress")?.coerceIn(1, 99),
                skipReason = if (title.isBlank()) "titre manquant" else null,
            )
        }
        return MigrationBundle(MigrationSource.Nuvio, out)
    }

    private fun parseCsvLines(source: MigrationSource, text: String): MigrationBundle {
        val lines = text.lines().map { it.trim() }.filter { it.isNotEmpty() }
        if (lines.size < 2) return MigrationBundle(source, emptyList(), listOf("CSV incomplet."))
        val entries = lines.drop(1).map { line ->
            val cols = line.split(',').map { it.trim() }
            val title = cols.getOrElse(0) { "" }
            val type = cols.getOrElse(1) { "movie" }.ifBlank { "movie" }
            val status = cols.getOrElse(2) { "" }
            val id = cols.getOrElse(3) { title.lowercase().replace(' ', '_') }
            MigrationEntry(title, id, type, simklCategory(status), null, if (title.isBlank()) "titre manquant" else null)
        }
        return MigrationBundle(source, entries)
    }

    private fun simklCategory(status: String): MigrationCategory = when (status.trim().lowercase()) {
        "completed", "watched" -> MigrationCategory.Watched
        "plantowatch", "watchlist" -> MigrationCategory.Watchlist
        "watching", "hold" -> MigrationCategory.Progress
        "favorite", "favorites" -> MigrationCategory.Favorites
        else -> MigrationCategory.Library
    }

    private fun JsonObject.str(key: String): String = (this[key] as? JsonPrimitive)?.content?.trim().orEmpty()
    private fun JsonObject.bool(key: String): Boolean = (this[key] as? JsonPrimitive)?.content == "true"
    private fun JsonObject.int(key: String): Int? = (this[key] as? JsonPrimitive)?.content?.toIntOrNull()
}
