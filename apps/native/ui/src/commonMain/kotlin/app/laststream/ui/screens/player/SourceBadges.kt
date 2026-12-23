package app.laststream.ui.screens.player

import androidx.compose.runtime.Immutable
import androidx.compose.ui.graphics.Color
import app.laststream.core.model.StreamSource

/** Groupe de résolution (`.src-group` du sélecteur web, ordre 4K → SD). */
internal enum class QualityGroup(val key: String, val chipLabel: String) {
    Uhd4k("2160p", "4K"),
    Qhd2k("1440p", "2K"),
    Fhd1080("1080p", "1080p"),
    Hd720("720p", "720p"),
    Sd("SD", "SD"),
    Other("other", "?"),
    ;

    fun heading(french: Boolean): String = when (this) {
        Uhd4k -> "4K · 2160p"
        Qhd2k -> "2K · 1440p"
        Fhd1080 -> "1080p · Full HD"
        Hd720 -> "720p · HD"
        Sd -> "SD"
        Other -> if (french) "Autre qualité" else "Other quality"
    }
}

/** Pastille technique colorée (`.bdg` dans `apps/web/src/styles/badges.css`). */
@Immutable
internal data class SourceBadgeStyle(
    val label: String,
    val bg: Color,
    val fg: Color,
    val border: Color,
    val bgEnd: Color? = null,
)

/** Fiche d'affichage complète d'une source (`.src2` dans `picker.ts` + `badges.ts`). */
@Immutable
internal data class SourceMeta(
    val group: QualityGroup,
    val qualityLabel: String,
    val sizeLabel: String?,
    val bitrateLabel: String?,
    val videoBadges: List<SourceBadgeStyle>,
    val audioBadges: List<SourceBadgeStyle>,
    val langBadges: List<String>,
    val origin: String?,
    val filename: String?,
    val releaseGroup: String?,
    val isHdr: Boolean,
    val isCached: Boolean,
)

/** Filtres et tri actifs dans le panneau Sources (`.s-bar` dans `picker.ts` + `rank.ts`). */
@Immutable
internal data class SourceFilterState(
    val resolutions: Set<QualityGroup> = emptySet(),
    val langs: Set<String> = emptySet(),
    val origins: Set<String> = emptySet(),
    val cachedOnly: Boolean = false,
    val hdrOnly: Boolean = false,
    val sort: SourceSort = SourceSort.Recommended,
) {
    val active: Boolean
        get() = resolutions.isNotEmpty() || langs.isNotEmpty() || origins.isNotEmpty() || cachedOnly || hdrOnly
}

/** Extraction pure des badges techniques, filtres, regroupements et raisons de recommandation. */
internal object SourceBadges {
    private val SOURCE_RULES = listOf(
        Regex("""(?i)remux""") to SourceBadgeStyle("REMUX", Color(0xFFE8C15A), Color(0xFF1A1305), Color(0xFFF6DC8F)),
        Regex("""(?i)blu-?ray|bdrip|brrip""") to SourceBadgeStyle("BluRay", Color(0xFF1E3A5F), Color(0xFFDBEAFE), Color(0xFF3B6EA5)),
        Regex("""(?i)web-?dl""") to SourceBadgeStyle("WEB-DL", Color(0xFF0E4F4F), Color(0xFFCCFBF1), Color(0xFF2A8C8C)),
        Regex("""(?i)web-?rip""") to SourceBadgeStyle("WEBRip", Color(0xFF3F4A1F), Color(0xFFECFCCB), Color(0xFF6B7F3A)),
        Regex("""(?i)hdtv|pdtv""") to SourceBadgeStyle("HDTV", Color(0xFF2A2636), Color(0xFFE4E0F0), Color(0xFF4A4560)),
        Regex("""(?i)dvd""") to SourceBadgeStyle("DVD", Color(0xFF2A2636), Color(0xFFE4E0F0), Color(0xFF4A4560)),
        Regex("""(?i)\bweb\b""") to SourceBadgeStyle("WEB", Color(0xFF2A2636), Color(0xFFE4E0F0), Color(0xFF4A4560)),
        Regex("""(?i)cam|telesync|\bts\b""") to SourceBadgeStyle("CAM", Color(0xFF5C1D1D), Color(0xFFFECACA), Color(0xFFA04848)),
    )

    private val CODEC_RULES = listOf(
        Regex("""(?i)\bav1\b|av01""") to SourceBadgeStyle("AV1", Color(0xFF5B21B6), Color(0xFFEDE9FE), Color(0xFF8B5CF6)),
        Regex("""(?i)\bvp9\b""") to SourceBadgeStyle("VP9", Color(0xFF374151), Color(0xFFF3F4F6), Color(0xFF6B7280)),
        Regex("""(?i)hevc|h\.?265|x\.?265""") to SourceBadgeStyle("HEVC · H.265", Color(0xFF1F2937), Color(0xFFDBEAFE), Color(0xFF60A5FA)),
        Regex("""(?i)avc|h\.?264|x\.?264""") to SourceBadgeStyle("AVC · H.264", Color(0xFF1F2937), Color(0xFFE5E7EB), Color(0xFF9CA3AF)),
    )

    private val AUDIO_RULES = listOf(
        Regex("""(?i)truehd""") to SourceBadgeStyle("TrueHD", Color(0xFF1E1B4B), Color(0xFFE0E7FF), Color(0xFF6366F1)),
        Regex("""(?i)dts-?hd[ .-]?ma|dts-?hd""") to SourceBadgeStyle("DTS-HD MA", Color(0xFF3B0A2A), Color(0xFFFCE7F3), Color(0xFFBE185D)),
        Regex("""(?i)dts[-:. ]?x\b""") to SourceBadgeStyle("DTS:X", Color(0xFF4A044E), Color(0xFFFAE8FF), Color(0xFFA21CAF)),
        Regex("""(?i)\bdts\b""") to SourceBadgeStyle("DTS", Color(0xFF3F1D4A), Color(0xFFF5E8FF), Color(0xFF86468F)),
        Regex("""(?i)ddp|dd\+|e-?ac-?3|eac3""") to SourceBadgeStyle("DD+", Color(0xFF0B3B2E), Color(0xFFD1FAE5), Color(0xFF10B981)),
        Regex("""(?i)\bdd\b|\bac-?3\b""") to SourceBadgeStyle("DD", Color(0xFF123524), Color(0xFFBBF7D0), Color(0xFF34D399)),
        Regex("""(?i)flac""") to SourceBadgeStyle("FLAC", Color(0xFF14365D), Color(0xFFDBEAFE), Color(0xFF3B82F6)),
        Regex("""(?i)opus""") to SourceBadgeStyle("Opus", Color(0xFF7C2D12), Color(0xFFFFEDD5), Color(0xFFEA580C)),
        Regex("""(?i)\baac\b""") to SourceBadgeStyle("AAC", Color(0xFF334155), Color(0xFFF1F5F9), Color(0xFF64748B)),
        Regex("""(?i)\bmp3\b""") to SourceBadgeStyle("MP3", Color(0xFF3F3F46), Color(0xFFF4F4F5), Color(0xFF71717A)),
    )

    private val DV_RE = Regex("""(?i)\b(dv|dovi|dolby[ .]?vision)\b""")
    private val HDR10P_RE = Regex("""(?i)hdr10\+|hdr10plus""")
    private val HDR10_RE = Regex("""(?i)hdr10\b""")
    private val HLG_RE = Regex("""(?i)\bhlg\b""")
    private val HDR_RE = Regex("""(?i)\bhdr\b""")
    private val BIT10_RE = Regex("""(?i)\b(10[- ]?bit|hi10p?)\b""")
    private val ATMOS_RE = Regex("""(?i)\batmos\b""")
    private val CHANNELS_RE = Regex("""\b([2578])[ .]([01])\b""")
    private val CACHED_RE = Regex("""(?i)⚡|\b(cached|en cache|instant|rd\+|ad\+|tb\+|pm\+|dl\+)\b""")
    private val FR_VARIANT_RE = Regex("""(?i)\b(truefrench|vff|vfq|vfi|vf2|vf)\b""")
    private val VOSTFR_RE = Regex("""(?i)\bvostfr\b""")
    private val RELEASE_GROUP_RE = Regex("""-([A-Za-z0-9]{2,18})(?:\.[a-z0-9]{2,4})?$""")

    private val BADGE_DV = SourceBadgeStyle("Dolby Vision", Color(0xFF0A0810), Color(0xFFF5F5F5), Color(0xFF8A8A8A))
    private val BADGE_HDR10P = SourceBadgeStyle("HDR10+", Color(0xFFF59E0B), Color(0xFF1C0A00), Color(0xFFFCD34D), Color(0xFFF97316))
    private val BADGE_HDR10 = SourceBadgeStyle("HDR10", Color(0xFFFCD34D), Color(0xFF1C0A00), Color(0xFFFDE68A), Color(0xFFFB923C))
    private val BADGE_HLG = SourceBadgeStyle("HLG", Color(0xFF7C2D12), Color(0xFFFED7AA), Color(0xFFC2410C))
    private val BADGE_HDR = SourceBadgeStyle("HDR", Color(0xFF9A3412), Color(0xFFFFEDD5), Color(0xFFEA580C))
    private val BADGE_BIT10 = SourceBadgeStyle("10-bit", Color(0xFF1E293B), Color(0xFFE2E8F0), Color(0xFF64748B))
    private val BADGE_ATMOS = SourceBadgeStyle("Atmos", Color(0xFF0F172A), Color(0xFFF8FAFC), Color(0xFF94A3B8), Color(0xFF334155))

    fun qualityGroup(source: StreamSource): QualityGroup = when (val h = SourceChoice.heightOf(source)) {
        2160 -> QualityGroup.Uhd4k
        1440 -> QualityGroup.Qhd2k
        1080 -> QualityGroup.Fhd1080
        720 -> QualityGroup.Hd720
        in 1..576 -> QualityGroup.Sd
        else -> QualityGroup.Other
    }

    fun truncateFilename(name: String): String =
        if (name.length <= 56) name else name.take(40) + "…" + name.takeLast(14)

    fun extractReleaseGroup(filename: String?): String? {
        if (filename.isNullOrBlank()) return null
        val m = RELEASE_GROUP_RE.find(filename.trim()) ?: return null
        val grp = m.groupValues[1]
        return grp.takeIf { it.any(Char::isLetter) }
    }

    fun parse(source: StreamSource, durationSec: Double? = null, french: Boolean = true): SourceMeta {
        val text = listOfNotNull(source.label, source.filename, source.quality).joinToString(" ")
        val group = qualityGroup(source)
        val qualityLabel = if (group == QualityGroup.Other) source.quality?.takeIf { it.isNotBlank() } ?: "?" else group.chipLabel
        val video = extractVideoBadges(text)
        val audio = extractAudioBadges(text)
        val rawFile = source.filename?.takeIf { it.isNotBlank() } ?: source.label.takeIf { it.contains('.') }
        return SourceMeta(
            group = group,
            qualityLabel = qualityLabel,
            sizeLabel = SourceChoice.sizeLabel(source.sizeBytes, french),
            bitrateLabel = SourceChoice.bitrateLabel(source.sizeBytes, durationSec),
            videoBadges = video,
            audioBadges = audio,
            langBadges = extractLangBadges(source, text),
            origin = source.origin.takeIf { it.isNotBlank() },
            filename = rawFile?.let(::truncateFilename),
            releaseGroup = extractReleaseGroup(rawFile),
            isHdr = video.any { it in HDR_BADGES },
            isCached = isCached(source),
        )
    }

    private val HDR_BADGES = setOf(BADGE_DV, BADGE_HDR10P, BADGE_HDR10, BADGE_HLG, BADGE_HDR)

    private fun isCached(source: StreamSource): Boolean = CACHED_RE.containsMatchIn("${source.label} ${source.origin}")

    private fun extractVideoBadges(text: String): List<SourceBadgeStyle> = buildList {
        SOURCE_RULES.firstOrNull { it.first.containsMatchIn(text) }?.let { add(it.second) }
        addHdrBadges(text)
        CODEC_RULES.firstOrNull { it.first.containsMatchIn(text) }?.let { add(it.second) }
        if (BIT10_RE.containsMatchIn(text)) add(BADGE_BIT10)
    }

    private fun MutableList<SourceBadgeStyle>.addHdrBadges(text: String) {
        if (DV_RE.containsMatchIn(text)) add(BADGE_DV)
        when {
            HDR10P_RE.containsMatchIn(text) -> add(BADGE_HDR10P)
            HDR10_RE.containsMatchIn(text) -> add(BADGE_HDR10)
            HDR_RE.containsMatchIn(text) -> add(BADGE_HDR)
        }
        if (HLG_RE.containsMatchIn(text)) add(BADGE_HLG)
    }

    private fun extractAudioBadges(text: String): List<SourceBadgeStyle> = buildList {
        AUDIO_RULES.firstOrNull { it.first.containsMatchIn(text) }?.let { add(it.second) }
        if (ATMOS_RE.containsMatchIn(text)) add(BADGE_ATMOS)
        CHANNELS_RE.find(text)?.let { m ->
            val ch = "${m.groupValues[1]}.${m.groupValues[2]}"
            add(SourceBadgeStyle(ch, Color(0xFF272335), Color(0xFFECE8F7), Color(0xFF6B6485)))
        }
    }

    private fun extractLangBadges(source: StreamSource, text: String): List<String> {
        val out = linkedSetOf<String>()
        FR_VARIANT_RE.find(text)?.let { out += it.groupValues[1].uppercase() }
        val base = SourceChoice.audioLangs(source)
        if ("MULTI" in base) out += "MULTI"
        if ("FR" in base && !hasFrenchVariant(out)) out += "VF"
        if (VOSTFR_RE.containsMatchIn(text)) out += "VOSTFR"
        if ("EN" in base && "MULTI" !in out) out += "VO"
        normalizeLangCode(source.language)?.let { mapped ->
            if (mapped != "VF" || !hasFrenchVariant(out)) out += mapped
        }
        return out.toList()
    }

    private fun hasFrenchVariant(badges: Set<String>): Boolean = badges.any { it.startsWith("VF") || it == "TRUEFRENCH" }

    private fun normalizeLangCode(code: String?): String? = when (code?.takeIf { it.isNotBlank() }?.uppercase()) {
        null -> null
        "FR", "FRA", "FRE" -> "VF"
        "EN", "ENG" -> "VO"
        else -> code.uppercase()
    }

    fun matchesLang(source: StreamSource, filter: String): Boolean {
        val langs = SourceChoice.audioLangs(source)
        return when (filter) {
            "VF" -> "FR" in langs
            "VO" -> "EN" in langs || ("FR" !in langs && langs.isNotEmpty())
            "MULTI" -> "MULTI" in langs
            else -> filter in langs
        }
    }

    private fun matchesFilters(s: StreamSource, f: SourceFilterState): Boolean {
        val resOk = f.resolutions.isEmpty() || qualityGroup(s) in f.resolutions
        val langOk = f.langs.isEmpty() || f.langs.any { matchesLang(s, it) }
        val origOk = f.origins.isEmpty() || s.origin in f.origins
        val cacheOk = !f.cachedOnly || isCached(s)
        val hdrOk = !f.hdrOnly || SourceChoice.hdrTag(s) != null
        return resOk && langOk && origOk && cacheOk && hdrOk
    }

    fun applyFilters(
        sources: List<StreamSource>,
        filters: SourceFilterState,
        durationSec: Double? = null,
    ): List<StreamSource> {
        val kept = sources.filter { matchesFilters(it, filters) }
        return when (filters.sort) {
            SourceSort.Recommended -> kept
            SourceSort.Quality -> kept.sortedWith(compareBy<StreamSource> { qualityGroup(it).ordinal }.thenByDescending { it.score })
            SourceSort.Size -> kept.sortedByDescending { it.sizeBytes ?: -1L }
            SourceSort.Bitrate -> kept.sortedByDescending { SourceChoice.bitrateKbps(it.sizeBytes, durationSec) ?: -1.0 }
        }
    }

    fun countByGroup(sources: List<StreamSource>): Map<QualityGroup, Int> =
        sources.groupingBy(::qualityGroup).eachCount()

    fun countByOrigin(sources: List<StreamSource>): List<Pair<String, Int>> =
        sources.filter { it.origin.isNotBlank() }
            .groupingBy { it.origin }
            .eachCount()
            .entries
            .sortedByDescending { it.value }
            .map { it.key to it.value }

    fun groupByQuality(sources: List<StreamSource>): List<Pair<QualityGroup, List<StreamSource>>> =
        QualityGroup.entries.mapNotNull { g ->
            val items = sources.filter { qualityGroup(it) == g }
            if (items.isEmpty()) null else g to items
        }

    fun recommendationReason(source: StreamSource, durationSec: Double?, french: Boolean): String {
        val langWord = langWordFor(SourceChoice.audioLangs(source), french)
        val head = if (french) "Meilleure $langWord disponible" else "Best $langWord available"
        val isSmooth4k = qualityGroup(source) == QualityGroup.Uhd4k && SourceChoice.isLightweight4k(source, durationSec)
        val smoothTag = if (isSmooth4k) if (french) "4K fluide" else "smooth 4K" else null
        val cachedTag = if (isCached(source)) if (french) "déjà en cache" else "cached" else null
        return listOfNotNull(head, smoothTag, cachedTag).joinToString(" · ")
    }

    private fun langWordFor(langs: List<String>, french: Boolean): String = when {
        "FR" in langs -> "VF"
        "MULTI" in langs -> "multi-audio"
        french -> "source"
        else -> "stream"
    }
}
