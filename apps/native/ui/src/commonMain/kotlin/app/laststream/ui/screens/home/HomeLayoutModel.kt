package app.laststream.ui.screens.home

import androidx.compose.runtime.Immutable
import app.laststream.core.model.HomeRow
import app.laststream.core.model.MediaType
import app.laststream.core.model.RowStyle
import app.laststream.core.model.TitleSummary
import app.laststream.core.repo.Settings
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** Filtres rapides de l'accueil (Tout / Films / Séries / Dispo hors-ligne). */
enum class HomeQuickFilter {
    All,
    Movies,
    Series,
    Offline,
}

/** Origine d'une rangée personnalisée ajoutée par l'utilisateur (genre, service de streaming ou mot-clé). */
enum class CustomRowKind {
    Genre,
    Service,
    Keyword,
}

/** Définition d'une rangée personnalisée de l'accueil (parité `homeCustom.ts` / `homeAdd.ts`). */
@Immutable
data class CustomHomeRow(
    val id: String,
    val title: String,
    val kind: CustomRowKind,
    val query: String,
    val mediaType: MediaType? = null,
)

/** Disposition personnalisée de l'accueil, persistée par profil dans [Settings]. */
@Immutable
data class HomeLayoutConfig(
    val order: List<String> = emptyList(),
    val hidden: Set<String> = emptySet(),
    val customRows: List<CustomHomeRow> = emptyList(),
    val quickFilter: HomeQuickFilter = HomeQuickFilter.All,
)

/**
 * Logique pure de personnalisation de l'accueil (parité `homeEdit.ts`, `homeLayout.ts`, `homeFilters.ts`) :
 * réordonnancement, masquage/affichage, création/suppression de rangées personnalisées et filtres rapides.
 */
object HomeLayoutEngine {
    const val MAX_CUSTOM_ROWS = 12
    private const val MAX_TITLE_LEN = 60
    private const val MAX_QUERY_LEN = 80

    fun fullOrder(config: HomeLayoutConfig, availableIds: List<String>): List<String> {
        val customIds = config.customRows.map { it.id }
        val known = (availableIds + customIds).distinct()
        val knownSet = known.toSet()
        val ordered = config.order.filter { it in knownSet }.distinct().toMutableList()
        val placed = ordered.toMutableSet()
        for (id in known) {
            if (placed.add(id)) ordered.add(id)
        }
        return ordered
    }

    fun visibleOrder(config: HomeLayoutConfig, availableIds: List<String>): List<String> =
        fullOrder(config, availableIds).filterNot { it in config.hidden }

    fun moveRow(
        config: HomeLayoutConfig,
        availableIds: List<String>,
        rowId: String,
        delta: Int,
    ): HomeLayoutConfig {
        if (delta == 0) return config
        val all = fullOrder(config, availableIds).toMutableList()
        val visible = all.filterNot { it in config.hidden }
        val fromVis = visible.indexOf(rowId)
        val toVis = fromVis + delta
        if (fromVis < 0 || toVis !in visible.indices) return config
        val otherId = visible[toVis]
        val a = all.indexOf(rowId)
        val b = all.indexOf(otherId)
        all[a] = otherId
        all[b] = rowId
        return config.copy(order = all)
    }

    fun setRowHidden(config: HomeLayoutConfig, rowId: String, hide: Boolean): HomeLayoutConfig {
        val next = if (hide) config.hidden + rowId else config.hidden - rowId
        return config.copy(hidden = next)
    }

    fun addCustomRow(
        config: HomeLayoutConfig,
        title: String,
        kind: CustomRowKind,
        query: String,
        mediaType: MediaType? = null,
        idSeed: Int = config.customRows.size + 1,
    ): HomeLayoutConfig {
        val cleanTitle = title.trim().take(MAX_TITLE_LEN)
        val cleanQuery = query.trim().take(MAX_QUERY_LEN)
        if (cleanTitle.isEmpty() || cleanQuery.isEmpty() || config.customRows.size >= MAX_CUSTOM_ROWS) return config
        var candidate = "custom:$idSeed"
        var salt = idSeed
        val existingIds = config.customRows.map { it.id }.toSet()
        while (candidate in existingIds) {
            salt++
            candidate = "custom:$salt"
        }
        val row = CustomHomeRow(candidate, cleanTitle, kind, cleanQuery, mediaType)
        val nextOrder = listOf(candidate) + config.order.filterNot { it == candidate }
        return config.copy(
            order = nextOrder,
            hidden = config.hidden - candidate,
            customRows = config.customRows + row,
        )
    }

    fun removeCustomRow(config: HomeLayoutConfig, rowId: String): HomeLayoutConfig = config.copy(
        order = config.order.filterNot { it == rowId },
        hidden = config.hidden - rowId,
        customRows = config.customRows.filterNot { it.id == rowId },
    )

    fun setQuickFilter(config: HomeLayoutConfig, filter: HomeQuickFilter): HomeLayoutConfig =
        config.copy(quickFilter = filter)

    fun reset(): HomeLayoutConfig = HomeLayoutConfig()

    fun titleKey(title: TitleSummary): String =
        "${if (title.type == MediaType.Series) "tv" else "movie"}:${title.id}"

    fun filterTitles(
        items: List<TitleSummary>,
        quickFilter: HomeQuickFilter,
        hiddenKeys: Set<String> = emptySet(),
        offlineKeys: Set<String> = emptySet(),
    ): List<TitleSummary> = items.filter { item ->
        val key = titleKey(item)
        if (key in hiddenKeys) return@filter false
        when (quickFilter) {
            HomeQuickFilter.All -> true
            HomeQuickFilter.Movies -> item.type == MediaType.Movie
            HomeQuickFilter.Series -> item.type == MediaType.Series
            HomeQuickFilter.Offline -> key in offlineKeys
        }
    }

    fun buildCustomHomeRow(row: CustomHomeRow, pool: List<TitleSummary>): HomeRow {
        val q = row.query.trim().lowercase()
        val matched = pool.distinctBy { titleKey(it) }.filter { item ->
            val mediaOk = row.mediaType == null || item.type == row.mediaType
            val textOk = item.title.lowercase().contains(q) || (item.overview?.lowercase()?.contains(q) == true)
            mediaOk && textOk
        }
        return HomeRow(id = row.id, title = row.title, items = matched, style = RowStyle.Posters)
    }
}

/** Persistance de [HomeLayoutConfig] par profil dans [Settings]. */
class HomeLayoutStore(
    private val settings: Settings,
    private val profileId: String? = null,
) {
    private val storageKey: String = "laststream.homelayout.${profileId ?: "local"}"

    fun load(): HomeLayoutConfig {
        val raw = settings.get(storageKey) ?: return HomeLayoutConfig()
        return runCatching { decodeConfig(Json.parseToJsonElement(raw).jsonObject) }.getOrDefault(HomeLayoutConfig())
    }

    fun save(config: HomeLayoutConfig) {
        settings.set(storageKey, encodeConfig(config).toString())
    }

    companion object {
        internal fun encodeConfig(c: HomeLayoutConfig): JsonObject = buildJsonObject {
            put("order", buildJsonArray { c.order.forEach { add(JsonPrimitive(it)) } })
            put("hidden", buildJsonArray { c.hidden.forEach { add(JsonPrimitive(it)) } })
            put("quickFilter", JsonPrimitive(c.quickFilter.name))
            put(
                "customRows",
                buildJsonArray {
                    c.customRows.forEach { r ->
                        add(
                            buildJsonObject {
                                put("id", JsonPrimitive(r.id))
                                put("title", JsonPrimitive(r.title))
                                put("kind", JsonPrimitive(r.kind.name))
                                put("query", JsonPrimitive(r.query))
                                r.mediaType?.let { put("mediaType", JsonPrimitive(it.name)) }
                            },
                        )
                    }
                },
            )
        }

        internal fun decodeConfig(obj: JsonObject): HomeLayoutConfig {
            val order = (obj["order"] as? JsonArray)?.mapNotNull { it.jsonPrimitive.contentOrNull }.orEmpty()
            val hidden = (obj["hidden"] as? JsonArray)?.mapNotNull { it.jsonPrimitive.contentOrNull }.orEmpty().toSet()
            val filterName = obj["quickFilter"]?.jsonPrimitive?.contentOrNull
            val filter = HomeQuickFilter.entries.firstOrNull { it.name == filterName } ?: HomeQuickFilter.All
            val rows = (obj["customRows"] as? JsonArray)?.mapNotNull { elem -> decodeCustomRow(elem.jsonObject) }.orEmpty()
            return HomeLayoutConfig(order = order, hidden = hidden, customRows = rows, quickFilter = filter)
        }

        private fun decodeCustomRow(obj: JsonObject): CustomHomeRow? {
            val id = obj["id"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() } ?: return null
            val title = obj["title"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() } ?: return null
            val query = obj["query"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() } ?: return null
            val kindName = obj["kind"]?.jsonPrimitive?.contentOrNull
            val kind = CustomRowKind.entries.firstOrNull { it.name == kindName } ?: CustomRowKind.Keyword
            val mediaName = obj["mediaType"]?.jsonPrimitive?.contentOrNull
            val mediaType = MediaType.entries.firstOrNull { it.name == mediaName }
            return CustomHomeRow(id = id, title = title, kind = kind, query = query, mediaType = mediaType)
        }
    }
}
