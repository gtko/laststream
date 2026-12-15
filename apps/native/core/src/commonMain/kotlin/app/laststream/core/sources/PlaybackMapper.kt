package app.laststream.core.sources

import app.laststream.core.api.bool
import app.laststream.core.api.num
import app.laststream.core.api.objects
import app.laststream.core.api.str
import app.laststream.core.model.SkipInfo
import app.laststream.core.model.SkipKind
import app.laststream.core.model.SkipSegment
import app.laststream.core.model.SubtitleFile
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/**
 * Lecture des réponses du lecteur complet, comme apps/web/src/player/skip.ts et extsubs.ts : segments de saut de
 * lastAddon (`/lt/skip`), sous-titres de l'extension OpenSubtitles (gratuite, interrogée par l'appareil). Pur, testé.
 */
object PlaybackMapper {
    /** Extension OpenSubtitles v3 de Stremio : gratuite, sans clé, interrogée directement par l'appareil. */
    const val OPENSUBTITLES_BASE = "https://opensubtitles-v3.strem.io"

    /** Plus court segment accepté (s). */
    const val MIN_SEGMENT = 3.0

    private val kinds = mapOf(
        "intro" to SkipKind.Intro, "recap" to SkipKind.Recap, "credits" to SkipKind.Credits,
        "postcredits" to SkipKind.PostCredits, "preview" to SkipKind.Preview,
    )

    /** Nom d'un type pour lastAddon (`intro`, `postcredits`…). */
    fun kindName(kind: SkipKind): String = kinds.entries.first { it.value == kind }.key

    /** `{segments: [{kind, start, end, inferred?, confidence?}], analyzing?}` → segments valides, triés. */
    fun parseSkip(resp: JsonElement?): SkipInfo {
        val obj = resp as? JsonObject ?: return SkipInfo()
        val segments = obj.objects("segments").mapNotNull(::segment).sortedBy { it.startSec }
        return SkipInfo(segments, obj.bool("analyzing") == true)
    }

    private fun segment(o: JsonObject): SkipSegment? {
        val kind = kinds[o.str("kind")] ?: return null
        val start = o.num("start")?.takeIf { it.isFinite() && it >= 0 } ?: return null
        val end = o.num("end")?.takeIf { it.isFinite() && it - start >= MIN_SEGMENT } ?: return null
        return SkipSegment(kind, start, end, inferred = o.bool("inferred") == true, confidence = o.num("confidence")?.takeIf { it.isFinite() })
    }

    /** Corps de `POST /lt/skip/submit` ; null si le segment n'est pas envoyable (moins de 3 s, hors durée). */
    fun skipSubmission(type: String, imdbId: String, season: Int, episode: Int, segment: SkipSegment, durationSec: Double): JsonObject? {
        if (!imdbId.startsWith("tt") || !(durationSec > 0) || !segment.startSec.isFinite() || !segment.endSec.isFinite()) return null
        if (segment.kind !in setOf(SkipKind.Intro, SkipKind.Recap, SkipKind.Credits)) return null
        val a = tenth(segment.startSec.coerceAtLeast(0.0))
        val b = tenth(segment.endSec.coerceAtMost(durationSec))
        if (b - a < MIN_SEGMENT) return null
        return buildJsonObject {
            put("type", type)
            put("imdbId", imdbId)
            put("season", season)
            put("episode", episode)
            put("kind", kindName(segment.kind))
            put("start", a)
            put("end", b)
            put("duration", tenth(durationSec))
        }
    }

    private fun tenth(v: Double): Double = kotlin.math.round(v * 10) / 10

    /** `…/subtitles/{movie|series}/{tt…[:s:e]}[/filename=…].json`. */
    fun openSubtitlesUrl(type: String, id: String, filename: String? = null): String {
        val extra = filename?.takeIf { it.isNotBlank() }?.let { "/filename=" + encode(it) }.orEmpty()
        return "$OPENSUBTITLES_BASE/subtitles/$type/${encode(id)}$extra.json"
    }

    /** Encodage d'un segment d'URL (lettres, chiffres et `-._~:` gardés). */
    fun encode(text: String): String = buildString {
        for (b in text.encodeToByteArray()) {
            val c = b.toInt().toChar()
            if (b >= 0 && (c.isLetterOrDigit() || c in "-._~:")) append(c)
            else append('%').append(((b.toInt() and 0xFF) + 0x100).toString(16).substring(1).uppercase())
        }
    }

    /** `{subtitles: [{id, url, lang, …}]}` → sous-titres (les URL non http(s) sont écartées). */
    fun parseSubtitles(resp: JsonElement?, source: String): List<SubtitleFile> {
        val obj = resp as? JsonObject ?: return emptyList()
        return obj.objects("subtitles").mapIndexedNotNull { i, s ->
            val url = s.str("url")?.takeIf { it.startsWith("https://") || it.startsWith("http://") } ?: return@mapIndexedNotNull null
            val lang = language(s.str("lang"))
            val id = s.str("id") ?: s.num("id")?.toLong()?.toString() ?: i.toString()
            val hash = s.bool("moviehash_match") == true || s.str("m") == "h" || s.str("m") == "hash"
            SubtitleFile("x:$source:$id", url, lang, lang.ifEmpty { s.str("lang").orEmpty() }, release(s), hash, source)
        }
    }

    private fun release(s: JsonObject): String = s.str("release") ?: s.str("filename") ?: s.str("SubFileName") ?: ""

    /** Sans doublon d'URL, au plus [perLang] par langue ; langue préférée d'abord, puis empreinte et release proches. */
    fun mergeSubtitles(lists: List<List<SubtitleFile>>, preferred: String, filename: String = "", perLang: Int = 4): List<SubtitleFile> {
        val seen = HashSet<String>()
        val counts = HashMap<String, Int>()
        val out = mutableListOf<SubtitleFile>()
        for (s in lists.flatten()) {
            val n = counts[s.language] ?: 0
            if (s.url in seen || n >= perLang) continue
            seen += s.url
            counts[s.language] = n + 1
            out += s
        }
        val pref = language(preferred)
        return out.withIndex().sortedWith(
            compareBy<IndexedValue<SubtitleFile>> { if (it.value.language == pref) 0 else if (it.value.language.isEmpty()) 2 else 1 }
                .thenByDescending { it.value.hashMatch }
                .thenByDescending { releaseSimilarity(filename, it.value.release) }
                .thenBy { it.index },
        ).map { it.value }
    }

    /** Ressemblance (0 à 1) entre deux noms de release : indice de Jaccard sur les mots. */
    fun releaseSimilarity(a: String, b: String): Double {
        val x = tokens(a)
        val y = tokens(b)
        if (x.isEmpty() || y.isEmpty()) return 0.0
        val inter = x.count { it in y }
        return inter.toDouble() / (x.size + y.size - inter)
    }

    private fun tokens(name: String): Set<String> =
        name.lowercase().replace(Regex("""\.(srt|ass|ssa|vtt|sub|mkv|mp4|avi)$"""), "")
            .split(Regex("[^a-z0-9]+")).filter { it.length > 1 }.toSet()

    private val iso2 = mapOf(
        "fre" to "fr", "fra" to "fr", "eng" to "en", "spa" to "es", "ger" to "de", "deu" to "de", "ita" to "it",
        "por" to "pt", "pob" to "pt", "dut" to "nl", "nld" to "nl", "jpn" to "ja", "kor" to "ko", "chi" to "zh",
        "zho" to "zh", "rus" to "ru", "ara" to "ar", "pol" to "pl", "swe" to "sv", "dan" to "da", "nor" to "no",
        "fin" to "fi", "tur" to "tr", "gre" to "el", "ell" to "el", "heb" to "he", "hin" to "hi", "cze" to "cs",
        "ces" to "cs", "hun" to "hu", "rum" to "ro", "ron" to "ro", "ukr" to "uk", "tha" to "th", "vie" to "vi",
    )

    /** Code ISO 639-1 d'un code de langue (`fre`, `FR`, `pt-BR` → `fr`, `fr`, `pt`) ; vide si inconnu ou `und`. */
    fun language(code: String?): String {
        val c = code?.lowercase()?.substringBefore('-')?.substringBefore('_')?.trim().orEmpty()
        if (c.isEmpty() || c == "und") return ""
        return iso2[c] ?: c.takeIf { it.length == 2 } ?: c
    }

}
