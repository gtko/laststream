package app.laststream.core.data

import app.laststream.core.model.HomeRow
import app.laststream.core.model.MediaType
import app.laststream.core.model.TitleDetail
import app.laststream.core.model.TitleSummary
import app.laststream.core.repo.CatalogRepository
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.put

/**
 * Onglet « Parcourir » du téléphone (ui/remoteBrowse.ts) : il n'a ni compte ni catalogue, il voit ce que voit l'écran
 * (mêmes rangées, mêmes filtres, profil enfant compris). Réponses courtes : chemins d'affiches TMDB, pas d'adresses.
 */
internal class PhoneBrowse(private val catalog: CatalogRepository) {
    private val image = Regex("(?:https://image\\.tmdb\\.org/t/p/[a-z0-9]+)?(/[A-Za-z0-9_-]+\\.(?:jpg|jpeg|png|webp))")

    /** Réponse à la demande [c], null si ce n'est pas une demande « Parcourir ». */
    suspend fun answer(c: JsonObject): JsonObject? = when ((c["a"] as? JsonPrimitive)?.contentOrNull) {
        "browse" -> rows(catalog.home())
        "find" -> find((c["q"] as? JsonPrimitive)?.contentOrNull.orEmpty())
        "detail" -> PhoneRemoteFrames.titleKey(c)?.let { (type, id) -> detail(catalog.detail(type, id)) }
        else -> null
    }

    private fun rows(home: List<HomeRow>) = buildJsonObject {
        put("kind", "rows")
        put("rows", buildJsonArray {
            home.filter { it.items.isNotEmpty() }.take(MAX_ROWS).forEach { row ->
                add(buildJsonObject { put("t", clip(row.title, NAME_MAX)); put("items", items(row.items, PER_ROW)) })
            }
        })
    }

    private suspend fun find(q: String): JsonObject {
        val found = if (q.trim().length < 2) emptyList() else catalog.search(q.trim())
        return buildJsonObject { put("kind", "find"); put("q", q); put("items", items(found.filter { it.posterUrl != null }, MAX_RESULTS)) }
    }

    private fun items(list: List<TitleSummary>, max: Int) = buildJsonArray {
        list.filter { t -> t.id.all { it.isDigit() } }.distinctBy(::key).take(max).forEach { t ->
            add(buildJsonObject { put("k", key(t)); put("n", clip(t.title, NAME_MAX)); put("p", path(t.posterUrl)); put("y", t.year?.toString().orEmpty()) })
        }
    }

    private fun detail(d: TitleDetail) = buildJsonObject {
        val t = d.summary
        put("kind", "detail")
        put("title", buildJsonObject {
            put("k", key(t))
            put("n", clip(t.title, NAME_MAX))
            put("y", t.year?.toString().orEmpty())
            put("p", path(t.posterUrl))
            put("b", path(t.backdropUrl))
            put("o", clip(t.overview.orEmpty(), OVERVIEW_MAX))
            put("g", buildJsonArray { d.genres.take(3).forEach { add(JsonPrimitive(clip(it, 30))) } })
            put("rt", d.runtimeMin?.let { if (it >= 60) "${it / 60} h ${(it % 60).toString().padStart(2, '0')}" else "$it min" }.orEmpty())
            put("s", d.seasons.count { it.number > 0 })
            put("tr", buildJsonArray { (listOfNotNull(d.trailerYoutubeKey) + d.trailers.map { it.key }).distinct().take(3).forEach { add(JsonPrimitive(it)) } })
        })
    }

    private fun key(t: TitleSummary) = (if (t.type == MediaType.Series) "tv:" else "movie:") + t.id

    private fun path(url: String?): String = url?.let { image.matchEntire(it)?.groupValues?.get(1) }.orEmpty()

    private fun clip(s: String, max: Int) = s.replace(Regex("\\s+"), " ").trim().take(max)

    private companion object {
        const val MAX_ROWS = 8
        const val PER_ROW = 14
        const val MAX_RESULTS = 30
        const val NAME_MAX = 80
        const val OVERVIEW_MAX = 700
    }
}
