package app.laststream.core.data

import app.laststream.core.api.ApiClient
import app.laststream.core.api.long
import app.laststream.core.api.obj
import app.laststream.core.api.objects
import app.laststream.core.api.str
import app.laststream.core.api.strings
import app.laststream.core.i18n.WhoStrings
import app.laststream.core.i18n.fill
import app.laststream.core.model.faces.AniCharacter
import app.laststream.core.model.faces.CastFace
import app.laststream.core.model.faces.CharImage
import app.laststream.core.model.faces.CharNames
import app.laststream.core.model.faces.CharRef
import app.laststream.core.model.faces.CharTitle
import app.laststream.core.repo.Settings
import io.ktor.http.HttpMethod
import io.ktor.http.encodeURLParameter
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject

/**
 * Images de référence des personnages (web : faces/charRefs.ts, LAST-1719), cherchées par l'appareil et jamais affichées :
 * wiki Fandom du titre (page du personnage et sa galerie), AniList pour un anime, images TMDB du titre où le comédien est
 * identifié (dessin animé). Seules les adresses sont gardées, 30 jours par titre dans les réglages locaux ; les requêtes
 * passent une à une, espacées (Fandom 0,3 s, AniList 2,5 s).
 */
class CharRefs(
    private val api: ApiClient,
    private val settings: Settings?,
    private val now: () -> Long,
    private val fandomGapMs: Long = FANDOM_GAP_MS,
    private val anilistGapMs: Long = ANILIST_GAP_MS,
) {
    private val gates = HashMap<String, Pair<Mutex, LongArray>>()

    /**
     * Personnages du titre et leurs images : wiki (ou AniList) en cache, puis images TMDB du titre ([stillsOf]). Film en
     * prises de vues réelles : seulement les personnages qui ont une page sur le wiki (la Chose, Groot…).
     */
    suspend fun of(cast: List<CastFace>, info: CharTitle, stillsOf: suspend (CastFace) -> List<String>): List<CharRef> {
        val people = cast.filter { CharNames.characterNames(it.role).isNotEmpty() }.take(if (info.animated) MAX_ANIMATED else MAX_LIVE)
        if (people.isEmpty()) return emptyList()
        val found = cached(info.key) ?: search(people, info).also { store(info.key, it) }
        return people.mapNotNull { c ->
            val names = CharNames.characterNames(c.role)
            val key = CharNames.key(c.id, names)
            val images = found[c.id].orEmpty().map { CharImage(it, true) } +
                (if (info.animated) runCatching { stillsOf(c) }.rethrowCancellation().getOrDefault(emptyList()).take(MAX_STILLS).map { CharImage(it, false) } else emptyList())
            images.takeIf { it.isNotEmpty() }?.let { CharRef(key, charPerson(c, names, info.animated, key), it) }
        }
    }

    private suspend fun search(people: List<CastFace>, info: CharTitle): Map<String, List<String>> {
        val found = HashMap<String, List<String>>()
        if (info.anime) {
            val nodes = anilistCharacters(info)
            for (c in people) CharNames.anilistImage(nodes, CharNames.characterNames(c.role))?.let { found[c.id] = listOf(it) }
        }
        val first = CharNames.characterNames(people.first().role).firstOrNull().orEmpty()
        val wiki = safe(null) { findWiki(info, first) } ?: return found
        for (c in people) {
            val urls = found[c.id].orEmpty().toMutableList()
            for (name in CharNames.characterNames(c.role)) {
                if (urls.size >= CharNames.MAX_WIKI_IMAGES) break
                urls += safe(emptyList()) { wikiImages(wiki, name, info) }
            }
            if (urls.isNotEmpty()) found[c.id] = urls.distinct().take(CharNames.MAX_WIKI_IMAGES)
        }
        return found
    }

    // ---------- Fandom ----------

    private suspend fun findWiki(info: CharTitle, first: String): String? = CharNames.wikiCandidates(info).firstOrNull { wiki ->
        CharNames.pickPage(safe(emptyList()) { wikiSearch(wiki, "$first ${info.english}") }, first, info.english) != null
    }

    private suspend fun wikiSearch(wiki: String, q: String): List<String> =
        fandom(wiki, mapOf("action" to "query", "list" to "search", "srsearch" to q, "srnamespace" to "0", "srlimit" to "8"))
            ?.obj("query")?.objects("search").orEmpty().mapNotNull { it.str("title") }

    private suspend fun wikiImages(wiki: String, name: String, info: CharTitle): List<String> {
        val page = CharNames.pickPage(wikiSearch(wiki, "$name ${info.english}"), name, info.english)
            ?: CharNames.pickPage(wikiSearch(wiki, name), name, info.english) ?: return emptyList()
        val pages = pagesOf(fandom(wiki, mapOf("action" to "query", "titles" to "$page|$page/Gallery", "prop" to "images|pageimages", "imlimit" to "200", "piprop" to "name")))
        val main = pages.firstOrNull { it.str("title") == page }?.str("pageimage")?.replace('_', ' ')
        val files = pages.flatMap { p -> p.objects("images").mapNotNull { it.str("title")?.substringAfter(':') } }
        val chosen = CharNames.pickFiles(files, main, name, page, info.english)
        if (chosen.isEmpty()) return emptyList()
        val infos = pagesOf(fandom(wiki, mapOf("action" to "query", "titles" to chosen.joinToString("|") { "File:$it" }, "prop" to "imageinfo", "iiprop" to "url", "iiurlwidth" to "512")))
        return infos.mapNotNull { p -> p.objects("imageinfo").firstOrNull()?.let { it.str("thumburl") ?: it.str("url") } }
            .filter { it.startsWith("https://static.wikia.nocookie.net/") }
    }

    private fun pagesOf(json: JsonObject?): List<JsonObject> =
        json?.obj("query")?.obj("pages")?.values.orEmpty().filterIsInstance<JsonObject>()

    private suspend fun fandom(wiki: String, params: Map<String, String>): JsonObject? = gated("fandom", fandomGapMs) {
        val query = (mapOf("format" to "json") + params).entries.joinToString("&") { (k, v) -> k + "=" + v.encodeURLParameter() }
        api.thirdParty("https://$wiki.fandom.com/api.php?$query") as? JsonObject
    }

    // ---------- AniList ----------

    private suspend fun anilistCharacters(info: CharTitle): List<AniCharacter> {
        for (s in listOf(info.english, info.original).filter { it.isNotBlank() }.distinct()) {
            val body = buildJsonObject {
                put("query", ANILIST_QUERY)
                putJsonObject("variables") { put("s", s) }
            }
            val reply = safe(null) { gated("anilist", anilistGapMs) { api.thirdParty(ANILIST, HttpMethod.Post, body = body) as? JsonObject } }
            val nodes = reply?.obj("data")?.obj("Media")?.obj("characters")?.objects("nodes").orEmpty().map(::aniCharacter)
            if (nodes.isNotEmpty()) return nodes
        }
        return emptyList()
    }

    private fun aniCharacter(o: JsonObject): AniCharacter {
        val n = o.obj("name")
        val names = listOfNotNull(n?.str("full"), n?.str("native")) + n?.strings("alternative").orEmpty()
        return AniCharacter(names, o.obj("image")?.str("large"))
    }

    // ---------- Débit et cache ----------

    /** Requêtes d'un même site l'une après l'autre, espacées d'au moins [gapMs]. */
    private suspend fun <T> gated(host: String, gapMs: Long, job: suspend () -> T): T {
        val (lock, last) = gates.getOrPut(host) { Mutex() to longArrayOf(Long.MIN_VALUE / 2) }
        return lock.withLock {
            val wait = last[0] + gapMs - now()
            if (wait > 0) delay(wait)
            try { job() } finally { last[0] = now() }
        }
    }

    private suspend fun <T> safe(fallback: T, job: suspend () -> T): T = runCatching { job() }.rethrowCancellation().getOrDefault(fallback)

    private fun readCache(): JsonObject = settings?.get(CACHE_KEY)?.let { runCatching { kotlinx.serialization.json.Json.parseToJsonElement(it).jsonObject }.getOrNull() } ?: JsonObject(emptyMap())

    /** Images trouvées pour ce titre il y a moins de 30 jours, null sinon. */
    private fun cached(key: String): Map<String, List<String>>? {
        val entry = readCache().obj(key) ?: return null
        val at = entry.long("at") ?: return null
        if (now() - at >= CACHE_MS) return null
        return entry.obj("images")?.mapValues { (_, v) -> (v as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.takeIf { p -> p.isString }?.content }.orEmpty() }
    }

    private fun store(key: String, images: Map<String, List<String>>) {
        val s = settings ?: return
        val entry = buildJsonObject {
            put("at", now())
            putJsonObject("images") { images.forEach { (id, urls) -> put(id, JsonArray(urls.map(::JsonPrimitive))) } }
        }
        val all = readCache() + (key to entry)
        val keep = all.entries.sortedByDescending { (it.value as? JsonObject)?.long("at") ?: 0L }.take(CACHE_TITLES)
        s.set(CACHE_KEY, JsonObject(keep.associate { it.key to it.value }).toString())
    }

    /** Affichage d'un personnage : son nom, et qui lui prête sa voix (dessin animé) ou son jeu (capture, images de synthèse). */
    private fun charPerson(c: CastFace, names: List<String>, animated: Boolean, key: String): CastFace {
        val s = WhoStrings.current
        return CastFace(c.id, CharNames.display(names), fill(if (animated) s.voiceOf else s.playedBy, "name" to c.name), c.photo, charKey = key)
    }

    companion object {
        const val MAX_ANIMATED = 16
        const val MAX_LIVE = 12
        const val MAX_STILLS = 3
        const val CACHE_KEY = "laststream.who.charRefs"
        const val CACHE_MS = 30L * 86_400_000L
        const val CACHE_TITLES = 12
        const val FANDOM_GAP_MS = 300L
        const val ANILIST_GAP_MS = 2_500L
        const val ANILIST = "https://graphql.anilist.co"
        const val ANILIST_QUERY = "query(\$s:String){Media(search:\$s,type:ANIME){characters(sort:[ROLE,RELEVANCE,ID],perPage:40){nodes{name{full native alternative}image{large}}}}}"
    }
}
