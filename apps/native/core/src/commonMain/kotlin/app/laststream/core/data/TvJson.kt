package app.laststream.core.data

import app.laststream.core.api.bool
import app.laststream.core.api.long
import app.laststream.core.api.num
import app.laststream.core.api.obj
import app.laststream.core.api.objects
import app.laststream.core.api.str
import app.laststream.core.model.EpgProgram
import app.laststream.core.model.ReplayOffer
import app.laststream.core.model.TvChannel
import app.laststream.core.model.TvShow
import app.laststream.core.model.TvStream
import app.laststream.core.tmdb.TmdbImages
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonPrimitive

/**
 * Lecture des réponses TV du serveur (services/core/src/lt/tv.ts) et de TMDB, aux formes qu'en attend le web
 * (apps/web/src/data/lt.ts `TvChannel`, data/showsApi.ts).
 */
internal object TvJson {
    /** Liste (tableau) ou page `{channels | items}` selon la version du serveur. */
    fun channelList(el: JsonElement): List<JsonObject> = when (el) {
        is JsonArray -> el.filterIsInstance<JsonObject>()
        is JsonObject -> el.objects("channels").ifEmpty { el.objects("items") }
        else -> emptyList()
    }

    /**
     * Chaîne du catalogue. [hls] donne l'adresse du relais signé pour un flux qui a une signature (`sig`), sinon le flux
     * est lu tel quel (ui/player.ts `sourcesOf` du lecteur externe : flux principal puis alternatives).
     */
    fun channel(o: JsonObject, hls: (url: String, sig: String) -> String): TvChannel? {
        val id = o.str("id")?.takeIf { it.isNotBlank() } ?: return null
        val main = listOfNotNull(o.str("url")?.let { it to o.str("sig") })
        val alts = o.objects("alternatives").mapNotNull { a -> a.str("url")?.let { it to a.str("sig") } }
        val streams = (main + alts).filter { it.first.isNotBlank() }
            .map { (url, sig) -> TvStream(if (sig.isNullOrBlank()) url else hls(url, sig)) }
            .distinct()
        val low = o.str("reliability") == "low" || (o.str("reliability") == null && o.bool("flaky") == true)
        val category = o.str("cat")?.takeIf { it.isNotBlank() } ?: o.objects("categories").firstOrNull()?.str("label").orEmpty()
        val rawLogo = o.str("logo")?.trim()
        val logo = when {
            rawLogo.isNullOrBlank() -> null
            rawLogo.startsWith("https://", ignoreCase = true) || rawLogo.startsWith("http://", ignoreCase = true) -> rawLogo
            rawLogo.startsWith("//") -> "https:$rawLogo"
            else -> null
        }
        val langs = o.objects("languages").mapNotNull { it.str("code")?.takeIf(String::isNotBlank) }
        return TvChannel(
            id = id,
            name = o.str("name")?.takeIf { it.isNotBlank() } ?: id,
            logo = logo,
            source = o.str("source").orEmpty(),
            fast = o.bool("fast") == true,
            category = category,
            streams = streams,
            epgId = o.str("epgId")?.takeIf { it.isNotBlank() } ?: id,
            unreliable = low,
            country = o.str("country").orEmpty(),
            languages = langs,
        )
    }

    /** Programme du guide (`channelId`, `start`, `stop` en secondes). */
    fun program(o: JsonObject): EpgProgram? {
        val ch = o.str("channelId") ?: return null
        val start = o.long("start") ?: return null
        val stop = o.long("stop")?.takeIf { it > start } ?: return null
        return EpgProgram(
            ch, start, stop, o.str("title").orEmpty(), desc = o.str("desc").orEmpty(),
            icon = o.str("icon")?.takeIf { it.startsWith("http") }, category = o.str("category").orEmpty(),
        )
    }

    fun programs(el: JsonElement): List<EpgProgram> = (el as? JsonArray)?.filterIsInstance<JsonObject>()?.mapNotNull(::program).orEmpty()

    /** Émission d'une réponse discover/tv (sans affiche : écartée). */
    fun show(o: JsonObject): TvShow? {
        val id = o["id"]?.jsonPrimitive?.intOrNull ?: return null
        val poster = o.str("poster_path")?.takeIf { it.isNotBlank() } ?: return null
        val genreIds = (o["genre_ids"] as? JsonArray)?.mapNotNull { it.jsonPrimitive.intOrNull }.orEmpty()
        return TvShow(
            id = id.toString(),
            name = o.str("name") ?: o.str("original_name").orEmpty(),
            posterUrl = TmdbImages.medium(poster),
            backdropUrl = TmdbImages.large(o.str("backdrop_path")),
            overview = o.str("overview").orEmpty(),
            popularity = o.num("popularity") ?: 0.0,
            genreIds = genreIds,
        )
    }

    /** Premier service gratuit (`free` puis `ads`, par priorité d'affichage) de la région, avec logo. */
    fun freeOffer(providers: JsonObject, region: String): ReplayOffer? {
        val r = providers.obj("results")?.obj(region) ?: return null
        return (r.objects("free") + r.objects("ads"))
            .filter { !it.str("logo_path").isNullOrBlank() }
            .sortedBy { it["display_priority"]?.jsonPrimitive?.intOrNull ?: 99 }
            .firstOrNull()
            ?.let { ReplayOffer(it.str("provider_name").orEmpty(), TmdbImages.small(it.str("logo_path"))) }
    }
}
