package app.laststream.player.mpv

import app.laststream.player.Track
import app.laststream.player.TrackKind
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull

/** Codes de langue : ISO 639-1 (fr), 639-2/B (fre) et 639-2/T (fra) ramenés à une même clé. */
internal object Languages {
    // 639-1 → variantes 639-2 (B puis T quand elles diffèrent). Langues courantes des catalogues ; les autres passent telles quelles.
    private val table: Map<String, List<String>> = mapOf(
        "fr" to listOf("fre", "fra"), "en" to listOf("eng"), "es" to listOf("spa"), "de" to listOf("ger", "deu"),
        "it" to listOf("ita"), "pt" to listOf("por"), "nl" to listOf("dut", "nld"), "ja" to listOf("jpn"),
        "ko" to listOf("kor"), "zh" to listOf("chi", "zho"), "ru" to listOf("rus"), "ar" to listOf("ara"),
        "pl" to listOf("pol"), "sv" to listOf("swe"), "da" to listOf("dan"), "no" to listOf("nor"), "fi" to listOf("fin"),
        "tr" to listOf("tur"), "el" to listOf("gre", "ell"), "he" to listOf("heb"), "hi" to listOf("hin"),
        "cs" to listOf("cze", "ces"), "hu" to listOf("hun"), "ro" to listOf("rum", "ron"), "uk" to listOf("ukr"),
        "th" to listOf("tha"), "vi" to listOf("vie"), "id" to listOf("ind"), "ca" to listOf("cat"), "eu" to listOf("baq", "eus"),
    )
    private val reverse: Map<String, String> = table.flatMap { (iso1, others) -> others.map { it to iso1 } }.toMap()

    /** Clé commune d'un code (`fre`, `fra`, `FR`, `fr-CA` → `fr`), ou le code tel quel s'il est inconnu. */
    fun key(code: String?): String? {
        val base = code?.trim()?.lowercase()?.substringBefore('-')?.substringBefore('_')?.takeIf { it.isNotEmpty() } ?: return null
        return reverse[base] ?: base
    }

    /** Liste pour `alang` / `slang` : chaque préférence suivie de ses variantes, sans doublon, dans l'ordre. */
    fun expand(codes: List<String>): List<String> = codes.flatMap { code ->
        val k = key(code) ?: return@flatMap emptyList()
        listOf(k) + table[k].orEmpty()
    }.distinct()

    fun same(a: String?, b: String?): Boolean = key(a) != null && key(a) == key(b)
}

/** Lecture de la propriété `track-list` (JSON de mpv) et choix automatique des pistes. */
internal object TrackSelection {
    private val json = Json { ignoreUnknownKeys = true }

    fun parseTrackList(text: String?): List<Track> {
        if (text.isNullOrBlank()) return emptyList()
        val array = runCatching { json.parseToJsonElement(text) as? JsonArray }.getOrNull() ?: return emptyList()
        return array.mapNotNull { element ->
            val obj = element as? JsonObject ?: return@mapNotNull null
            fun str(name: String) = (obj[name] as? JsonPrimitive)?.contentOrNull
            fun flag(name: String) = (obj[name] as? JsonPrimitive)?.booleanOrNull ?: false
            val kind = when (str("type")) {
                "audio" -> TrackKind.Audio
                "sub" -> TrackKind.Subtitle
                "video" -> TrackKind.Video
                else -> return@mapNotNull null
            }
            // Pochettes d'album (image fixe) : pas une vraie piste vidéo.
            if (kind == TrackKind.Video && (flag("albumart") || flag("image"))) return@mapNotNull null
            Track(
                id = (obj["id"] as? JsonPrimitive)?.intOrNull ?: return@mapNotNull null,
                kind = kind,
                title = str("title"),
                language = str("lang"),
                codec = str("codec"),
                default = flag("default"),
                forced = flag("forced"),
                external = flag("external"),
                selected = flag("selected"),
            )
        }
    }

    /**
     * Piste audio : la première langue préférée présente (piste « default » d'abord parmi celles de cette langue), sinon
     * la piste « default », sinon la première.
     */
    fun chooseAudio(tracks: List<Track>, preferred: List<String>): Int? {
        val audio = tracks.filter { it.kind == TrackKind.Audio }
        if (audio.isEmpty()) return null
        for (lang in preferred) {
            val matches = audio.filter { Languages.same(it.language, lang) }
            if (matches.isNotEmpty()) return (matches.firstOrNull { it.default } ?: matches.first()).id
        }
        return (audio.firstOrNull { it.default } ?: audio.first()).id
    }

    /**
     * Sous-titres, `null` = aucun :
     * - si l'audio choisi est déjà dans la langue de sous-titres préférée (ou s'il n'y a pas de préférence), seulement
     *   une piste forcée dans la langue de l'audio (passages en langue étrangère) ;
     * - sinon la première langue préférée présente, piste complète d'abord (« default » en tête), forcée à défaut.
     */
    fun chooseSubtitle(tracks: List<Track>, preferred: List<String>, audioLanguage: String?): Int? {
        val subs = tracks.filter { it.kind == TrackKind.Subtitle }
        if (subs.isEmpty()) return null
        fun forcedIn(lang: String?) = subs.firstOrNull { it.forced && Languages.same(it.language, lang) }?.id
        if (preferred.isEmpty() || Languages.same(preferred.first(), audioLanguage)) return forcedIn(audioLanguage)
        for (lang in preferred) {
            if (Languages.same(lang, audioLanguage)) return forcedIn(audioLanguage)
            val matches = subs.filter { Languages.same(it.language, lang) }
            val full = matches.filterNot { it.forced }
            if (full.isNotEmpty()) return (full.firstOrNull { it.default } ?: full.first()).id
            if (matches.isNotEmpty()) return matches.first().id
        }
        return forcedIn(audioLanguage)
    }

    /** Choix complet : (audio, sous-titres). */
    fun choose(tracks: List<Track>, audioPrefs: List<String>, subtitlePrefs: List<String>): Pair<Int?, Int?> {
        val audio = chooseAudio(tracks, audioPrefs)
        val audioLang = tracks.firstOrNull { it.kind == TrackKind.Audio && it.id == audio }?.language
        return audio to chooseSubtitle(tracks, subtitlePrefs, audioLang)
    }
}
