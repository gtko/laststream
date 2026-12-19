package app.laststream.ui.screens.player

import app.laststream.core.model.StreamSource
import app.laststream.ui.screens.detail.tx

/** Groupe de résolution du sélecteur de sources (`QualityGroupKey` du web), du plus haut au plus bas. */
enum class SourceGroup(val label: String) { Uhd("4K"), Qhd("2K"), Fhd("1080p"), Hd("720p"), Sd("SD"), Other("?") }

/** Filtre de langue du sélecteur (`LangFilter` du web). */
enum class LangFilter(val label: String) { Fr("VF"), Vo("VO"), Multi("Multi") }

/** Tri du sélecteur (`SortKey` du web). */
enum class SourceSort { Recommended, Quality, Size, Bitrate }

/** Filtres actifs du sélecteur (`SourceFilters` du web). */
data class SourceFilters(
    val groups: Set<SourceGroup> = emptySet(),
    val langs: Set<LangFilter> = emptySet(),
    val cachedOnly: Boolean = false,
    val hdrOnly: Boolean = false,
    val origins: Set<String> = emptySet(),
) {
    val active: Boolean get() = groups.isNotEmpty() || langs.isNotEmpty() || cachedOnly || hdrOnly || origins.isNotEmpty()
}

/**
 * Ce que montre une carte du sélecteur (`itemHtml` de sources/picker.ts) : type de source, codec, HDR, audio, langues,
 * cache, débit. Lu dans les détails du serveur s'ils existent, sinon dans le libellé et le nom de fichier. Pur, testé.
 */
object SourceFacts {
    private val TYPES = listOf(
        "REMUX" to Regex("""(?i)\bremux\b"""), "BluRay" to Regex("""(?i)blu-?ray|\bbdrip\b|\bbrrip\b"""),
        "WEB-DL" to Regex("""(?i)web-?dl|\bweb\b"""), "WEBRip" to Regex("""(?i)web-?rip"""), "HDTV" to Regex("""(?i)\bhdtv\b"""),
    )
    private val CODECS = listOf("HEVC" to Regex("""(?i)hevc|[xh][ .]?265"""), "AVC" to Regex("""(?i)\bavc\b|[xh][ .]?264"""), "AV1" to Regex("""(?i)\bav1\b"""))
    private val HDRS = listOf("DV" to Regex("""(?i)\b(dv|dovi)\b|dolby.?vision"""), "HDR10+" to Regex("""(?i)hdr10\+|hdr10plus"""), "HDR10" to Regex("""(?i)\bhdr10\b"""), "HDR" to Regex("""(?i)\bhdr\b"""))
    private val AUDIOS = listOf(
        "TrueHD" to Regex("""(?i)truehd"""), "Atmos" to Regex("""(?i)atmos"""), "DTS-HD MA" to Regex("""(?i)dts-?hd"""),
        "DTS" to Regex("""(?i)\bdts\b(?!-?hd)"""), "DD+" to Regex("""(?i)\b(ddp|dd\+|e-?ac-?3)"""), "DD" to Regex("""(?i)\b(ac-?3|dd)\b(?!\+)"""),
        "AAC" to Regex("""(?i)\baac\b"""), "Opus" to Regex("""(?i)\bopus\b"""),
    )
    private val CHANNELS = Regex("""\b([2578])[ .]([01])\b""")
    private val LANG_RE = listOf(
        "MULTI" to Regex("""(?i)\bmulti\b"""), "VFF" to Regex("""(?i)\b(vff|truefrench)\b"""), "VFQ" to Regex("""(?i)\bvfq\b"""),
        "VF" to Regex("""(?i)\b(vf|vf2|french)\b"""), "VOSTFR" to Regex("""(?i)\bvostfr\b"""),
    )
    private val CACHED = Regex("""⚡|\[(rd|ad|pm|tb|dl)\+]""", RegexOption.IGNORE_CASE)

    private fun text(s: StreamSource) = listOfNotNull(s.label, s.filename).joinToString(" ")
    private fun first(table: List<Pair<String, Regex>>, t: String) = table.firstOrNull { it.second.containsMatchIn(t) }?.first

    fun group(s: StreamSource): SourceGroup = when (SourceChoice.heightOf(s)) {
        2160 -> SourceGroup.Uhd
        1440 -> SourceGroup.Qhd
        1080 -> SourceGroup.Fhd
        720 -> SourceGroup.Hd
        576, 480, 360 -> SourceGroup.Sd
        else -> SourceGroup.Other
    }

    fun sourceType(s: StreamSource): String? = s.sourceType ?: first(TYPES, text(s))
    fun codec(s: StreamSource): String? = s.codec ?: first(CODECS, text(s))

    /** HDR10 n'est pas répété quand HDR10+ est là ; « HDR » seul quand rien de plus précis. */
    fun hdr(s: StreamSource): List<String> {
        if (s.hdr.isNotEmpty()) return s.hdr
        val t = text(s)
        val found = HDRS.filter { it.second.containsMatchIn(t) }.map { it.first }
        val precise = found.filter { it != "HDR" && !(it == "HDR10" && "HDR10+" in found) }
        return precise.ifEmpty { found }
    }

    /** « TrueHD Atmos 7.1 », vide si inconnu. */
    fun audio(s: StreamSource): String {
        val t = text(s)
        val codecs = s.audio.ifEmpty { AUDIOS.filter { it.second.containsMatchIn(t) }.map { it.first } }.take(2)
        val ch = CHANNELS.find(t)?.let { "${it.groupValues[1]}.${it.groupValues[2]}" }
        return (codecs + listOfNotNull(ch)).joinToString(" ")
    }

    /** Pastilles de langue (VF, VFF, MULTI, VOSTFR, VO…) : codes du serveur, sinon nom de la release. */
    fun langs(s: StreamSource): List<String> {
        val codes = s.language?.split(',')?.map { it.trim().lowercase() }?.filter { it.isNotEmpty() }.orEmpty()
        if (codes.isNotEmpty()) return codes.map { LANG_CODES[it] ?: it.uppercase() }.distinct()
        return LANG_RE.filter { it.second.containsMatchIn(text(s)) }.map { it.first }.let { l -> if ("VFF" in l || "VFQ" in l) l - "VF" else l }
    }

    private val LANG_CODES = mapOf("fr" to "VF", "multi" to "MULTI", "original" to "VO", "en" to "VO", "es" to "ES", "de" to "DE", "it" to "IT")

    fun hasFrench(s: StreamSource): Boolean = langs(s).any { it == "VF" || it == "VFF" || it == "VFQ" || it == "MULTI" }

    fun matches(s: StreamSource, l: LangFilter): Boolean {
        val b = langs(s)
        return when (l) {
            LangFilter.Multi -> "MULTI" in b
            LangFilter.Fr -> hasFrench(s) && !b.all { it == "VOSTFR" }
            LangFilter.Vo -> "VO" in b || "VOSTFR" in b || (!hasFrench(s) && b.isNotEmpty())
        }
    }

    fun cached(s: StreamSource): Boolean = s.cached ?: CACHED.containsMatchIn(s.label)

    /** « 15 Mb/s » (débit annoncé ou estimé), null si inconnu. */
    fun bitrateLabel(s: StreamSource, minutes: Int): String? = SourceBalance.estKbps(s, minutes)?.let { "≈ ${(it + 500) / 1000} Mb/s" }

    fun applyFilters(list: List<StreamSource>, f: SourceFilters): List<StreamSource> = list.filter { s ->
        (f.groups.isEmpty() || group(s) in f.groups) &&
            (f.langs.isEmpty() || f.langs.any { matches(s, it) }) &&
            (!f.cachedOnly || cached(s)) && (!f.hdrOnly || hdr(s).isNotEmpty()) &&
            (f.origins.isEmpty() || s.origin in f.origins)
    }

    /** Tri stable ; `Recommended` garde l'ordre du classement ([SourceChoice.rank]). */
    fun sort(list: List<StreamSource>, key: SourceSort, minutes: Int): List<StreamSource> = when (key) {
        SourceSort.Recommended -> list
        SourceSort.Quality -> list.sortedWith(compareBy<StreamSource> { group(it).ordinal }.thenByDescending { it.score })
        SourceSort.Size -> list.sortedByDescending { it.sizeBytes ?: -1 }
        SourceSort.Bitrate -> list.sortedByDescending { SourceBalance.estKbps(it, minutes) ?: -1 }
    }

    /** Groupes par résolution (4K → SD), vides omis, ordre interne conservé. */
    fun groups(list: List<StreamSource>): List<Pair<SourceGroup, List<StreamSource>>> =
        SourceGroup.entries.map { g -> g to list.filter { group(it) == g } }.filter { it.second.isNotEmpty() }

    /** Nombre de sources par origine, de la plus fournie à la moins fournie. */
    fun origins(list: List<StreamSource>): List<Pair<String, Int>> =
        list.groupingBy { it.origin }.eachCount().entries.sortedWith(compareByDescending<Map.Entry<String, Int>> { it.value }.thenBy { it.key }).map { it.key to it.value }

    /** « Pourquoi ce choix » (`recommendationReason` du web) pour la source recommandée. */
    fun reason(s: StreamSource, minutes: Int): String {
        val lang = if (hasFrench(s)) tx("Meilleure VF", "Best French") else tx("Meilleure VO", "Best original")
        val light = if (SourceBalance.isBalanced(s, minutes, SourceBalance.DEFAULT_MAX_KBPS) && group(s) == SourceGroup.Uhd) tx(" · 4K légère", " · light 4K") else ""
        val rate = bitrateLabel(s, minutes)?.let { " ($it)" }.orEmpty()
        val cache = if (cached(s)) tx(", déjà en cache", ", already cached") else ""
        return lang + tx(" disponible", " available") + light + rate + cache
    }
}
