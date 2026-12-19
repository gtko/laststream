package app.laststream.core.sources

import app.laststream.core.api.bool
import app.laststream.core.api.long
import app.laststream.core.api.num
import app.laststream.core.api.obj
import app.laststream.core.api.objects
import app.laststream.core.api.str
import app.laststream.core.api.strings
import app.laststream.core.model.StreamSource
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/** Extension que l'appareil doit interroger lui-même (le serveur n'a pas pu la joindre) : son URL `/stream` pour ce titre. */
data class DeviceTarget(val addonId: String, val url: String)

/** Réponse de `GET /{config}/stream/{type}/{id}.json` lue. */
data class StreamsResponse(
    val sources: List<StreamSource>,
    val pending: List<String>,
    val deviceFetch: List<DeviceTarget>,
    val notYetDigital: Boolean = false,
    val notice: String? = null,
)

/**
 * Lecture des flux Stremio (réponse du serveur ou d'une extension interrogée par l'appareil) vers `StreamSource`.
 * Seuls les liens HTTP(S) sont gardés : un torrent sans lien (`infoHash` seul, débridage « client ») n'est pas lisible ici.
 * Les en-têtes `behaviorHints.proxyHeaders.request` (ou `headers`) de l'extension sont transmis au lecteur, qui va
 * chercher le flux directement (jamais de relais par le serveur).
 */
object StreamMapper {

    fun parseResponse(raw: JsonObject): StreamsResponse = StreamsResponse(
        sources = raw.objects("streams").mapIndexedNotNull { i, s -> toSource(s, i, null) }.let(::sort),
        pending = raw.strings("pending"),
        deviceFetch = parseDeviceTargets(raw),
        notYetDigital = raw.bool("notYetDigital") == true,
        notice = raw.str("notice"),
    )

    /** Entrées valides de `deviceFetch` : nom et URL http(s), sans doublon. */
    fun parseDeviceTargets(raw: JsonObject): List<DeviceTarget> =
        raw.objects("deviceFetch").mapNotNull { e ->
            val url = e.str("url") ?: return@mapNotNull null
            val id = e.str("addonId")?.trim() ?: return@mapNotNull null
            if (!Regex("^https?://", RegexOption.IGNORE_CASE).containsMatchIn(url)) null else DeviceTarget(id, url)
        }.distinctBy { it.url }

    /** Flux d'une extension interrogée directement (corps Stremio `{streams: [...]}`), nommés d'après l'extension. */
    fun parseAddonStreams(raw: JsonObject, target: DeviceTarget): List<StreamSource> =
        raw.objects("streams").mapIndexedNotNull { i, s -> toSource(s, i, addonName(target)) }

    /** Nom affiché d'une extension : son nom s'il n'est pas générique, sinon l'hôte de son adresse. */
    fun addonName(target: DeviceTarget): String {
        val generic = target.addonId.trim().lowercase() in setOf("", "addon amont", "torznab", "source")
        if (!generic) return target.addonId.trim()
        return Regex("^https?://(?:www\\.)?([^/:?#]+)", RegexOption.IGNORE_CASE).find(target.url)?.groupValues?.get(1) ?: target.addonId
    }

    /** Fusion sans doublon d'URL, triée par score décroissant (ordre d'origine à score égal). */
    fun merge(a: List<StreamSource>, b: List<StreamSource>): List<StreamSource> = sort((a + b).distinctBy { it.url })

    fun sort(list: List<StreamSource>): List<StreamSource> = list.sortedByDescending { it.score }

    private fun toSource(s: JsonObject, index: Int, addon: String?): StreamSource? {
        val url = s.str("url")?.takeIf { Regex("^https?://", RegexOption.IGNORE_CASE).containsMatchIn(it) } ?: return null
        val hints = s.obj("behaviorHints") ?: JsonObject(emptyMap())
        val info = s.obj("laststream")
        val name = s.str("name").orEmpty()
        val title = s.str("title") ?: s.str("description") ?: ""
        val filename = info?.str("filename") ?: hints.str("filename")
        val text = listOf(name, title, filename.orEmpty()).joinToString(" ")
        val quality = info?.str("resolution")?.takeIf { it != "unknown" } ?: resolutionOf(text)
        val languages = info?.strings("languages").orEmpty()
        val origin = info?.objects("origins")?.firstNotNullOfOrNull { it.str("name") } ?: addon ?: "Laststream"
        val score = info?.num("score") ?: deviceScore(quality, text, languages)
        return StreamSource(
            id = "${origin}#$index#${url.hashCode()}",
            label = labelOf(name, title),
            url = url,
            origin = origin,
            quality = quality,
            sizeBytes = info?.long("sizeBytes") ?: hints.long("videoSize") ?: sizeOf(text),
            language = languages.joinToString(",").ifEmpty { null },
            headers = headersOf(hints),
            filename = filename,
            score = score,
            notWebReady = hints.bool("notWebReady") == true,
            sourceType = info?.str("source")?.takeIf { it.isNotBlank() && it != "unknown" },
            codec = info?.str("codec")?.takeIf { it.isNotBlank() && it != "unknown" },
            hdr = info?.strings("hdr").orEmpty(),
            audio = info?.strings("audio").orEmpty(),
            cached = info?.bool("cached"),
            bitrateKbps = info?.long("estBitrateKbps"),
            releaseGroup = info?.str("releaseGroup"),
        )
    }

    /** Libellé sur une ou deux lignes : nom de l'extension (« Laststream 1080p ») puis description. */
    private fun labelOf(name: String, title: String): String =
        listOf(name.trim(), title.trim()).filter { it.isNotEmpty() }.joinToString("\n").ifEmpty { "Source" }

    /** En-têtes HTTP exigés par l'hébergeur (`proxyHeaders.request` au format Stremio, ou `headers`). */
    fun headersOf(hints: JsonObject): Map<String, String> {
        val block = hints.obj("proxyHeaders")?.obj("request") ?: hints.obj("headers") ?: return emptyMap()
        return block.entries.mapNotNull { (k, v) -> (v as? JsonPrimitive)?.takeIf { it.isString }?.let { k to it.content } }.toMap()
    }

    fun resolutionOf(text: String): String? = when {
        Regex("2160p?|\\b4k\\b|\\buhd\\b", RegexOption.IGNORE_CASE).containsMatchIn(text) -> "2160p"
        Regex("\\b1440[pi]\\b", RegexOption.IGNORE_CASE).containsMatchIn(text) -> "1440p"
        Regex("1080p?|\\bfhd\\b", RegexOption.IGNORE_CASE).containsMatchIn(text) -> "1080p"
        Regex("720p?", RegexOption.IGNORE_CASE).containsMatchIn(text) -> "720p"
        Regex("480p?", RegexOption.IGNORE_CASE).containsMatchIn(text) -> "480p"
        else -> null
    }

    private fun sizeOf(text: String): Long? {
        val m = Regex("(\\d+(?:[.,]\\d+)?)\\s*(tb|to|gb|go|mb|mo)\\b", RegexOption.IGNORE_CASE).find(text) ?: return null
        val n = m.groupValues[1].replace(',', '.').toDoubleOrNull() ?: return null
        val mult = when (m.groupValues[2].lowercase()) { "tb", "to" -> 1e12; "gb", "go" -> 1e9; else -> 1e6 }
        return (n * mult).toLong()
    }

    /** Score d'un flux sans objet `laststream` (extension interrogée par l'appareil), comme deviceFetch.ts du web. */
    private fun deviceScore(quality: String?, text: String, languages: List<String>): Double {
        val res = when (quality) { "2160p" -> 400; "1440p" -> 350; "1080p" -> 300; "720p" -> 200; "480p" -> 100; else -> 0 }
        val fr = languages.any { it == "fr" || it == "multi" } || Regex("\\b(french|vff|vfq|truefrench|multi)\\b", RegexOption.IGNORE_CASE).containsMatchIn(text)
        val cam = Regex("\\bcam\\b|hdcam|\\bts\\b|telesync", RegexOption.IGNORE_CASE).containsMatchIn(text)
        return res + (if (fr) 20 else 0) + (if (cam) -300 else 0).toDouble()
    }
}
