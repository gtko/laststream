package app.laststream.ui.screens.player

import app.laststream.core.i18n.PlayerTexts
import app.laststream.core.model.SkipKind
import app.laststream.core.model.SkipSegment
import app.laststream.player.MediaChapter

/** Repère sur la barre de lecture, en fraction de la durée. */
data class SeekMark(val kind: SkipKind?, val from: Float, val to: Float)

/** Carte « Épisode suivant » : visible, secondes avant le lancement automatique (null : pas de compte à rebours), part restante. */
data class NextCard(val show: Boolean, val countdown: Int? = null, val ratio: Float = 0f)

/**
 * Passer l'intro / le générique, port de apps/web/src/player/skip.ts et fileMarkers.ts : segment actif, début du générique,
 * carte « épisode suivant », saut automatique, repères de la barre, segments tirés des chapitres nommés du fichier, et
 * priorité des repères posés à la main. Fonctions pures, testées.
 */
object SkipLogic {
    private const val SHOW_MIN_CONFIDENCE = 0.5
    private const val AUTO_MIN_CONFIDENCE = 0.7
    private const val CREDITS_MIN_CONFIDENCE = 0.6
    private const val TRUSTED_CONFIDENCE = 0.9
    private const val FALLBACK_TAIL = 25.0
    private const val NEXT_COUNTDOWN = 10

    /** Confiance d'un repère du fichier (chapitre nommé). */
    const val FILE_CONFIDENCE = 0.95

    private val skippable = setOf(SkipKind.Intro, SkipKind.Recap, SkipKind.Preview)

    private fun confident(s: SkipSegment, min: Double = SHOW_MIN_CONFIDENCE) = (s.confidence ?: 1.0) >= min

    /** Segment à proposer à l'instant [t] (intro, récap, aperçu ; le générique relève de la carte « épisode suivant »). */
    fun active(segments: List<SkipSegment>, t: Double): SkipSegment? =
        segments.firstOrNull { it.kind in skippable && confident(it) && t >= it.startSec - 0.25 && t < it.endSec - 1 }

    /** Générique fiable : ni déduit ni peu sûr, dans les 15 % finaux (4 min au plus) ; un repère sûr peut commencer à 30 % (12 min). */
    private fun validCredits(s: SkipSegment, duration: Double): Boolean {
        if (s.kind != SkipKind.Credits || s.inferred) return false
        val c = s.confidence
        if (c != null && c < CREDITS_MIN_CONFIDENCE) return false
        val trusted = s.own || (c != null && c >= TRUSTED_CONFIDENCE)
        val window = if (trusted) minOf(duration * 0.3, 720.0) else minOf(duration * 0.15, 240.0)
        return s.startSec >= duration - window && s.startSec < duration
    }

    /** Début du générique quand il est vraiment repéré, sinon null. */
    fun realCreditsStart(segments: List<SkipSegment>, duration: Double): Double? =
        if (duration > 0) segments.firstOrNull { validCredits(it, duration) }?.startSec else null

    /** Début du générique : segment valide, sinon les 25 dernières secondes. */
    fun creditsStart(segments: List<SkipSegment>, duration: Double): Double? {
        if (!(duration > 0)) return null
        return realCreditsStart(segments, duration) ?: if (duration > FALLBACK_TAIL * 2) duration - FALLBACK_TAIL else null
    }

    /**
     * Carte « épisode suivant » : proposée dès le générique ; le compte à rebours (10 s) n'existe qu'en enchaînement
     * automatique, ne démarre que dans les 10 dernières secondes et attend la fin d'une scène post-générique.
     */
    fun nextCard(segments: List<SkipSegment>, t: Double, duration: Double, hasNext: Boolean, auto: Boolean): NextCard {
        val hidden = NextCard(false)
        if (!hasNext || !(duration > 0)) return hidden
        val start = creditsStart(segments, duration) ?: return hidden
        if (t < start) return hidden
        if (segments.any { (it.kind == SkipKind.Intro || it.kind == SkipKind.Recap) && t >= it.startSec && t < it.endSec }) return hidden
        if (!auto) return NextCard(true)
        val post = segments.firstOrNull { it.kind == SkipKind.PostCredits && it.startSec >= start - 1 }
        val from = maxOf(post?.let { maxOf(start, it.endSec) } ?: start, duration - NEXT_COUNTDOWN)
        if (t < from) return NextCard(true)
        val countdown = maxOf(0, NEXT_COUNTDOWN - (t - from).toInt())
        return NextCard(true, countdown, countdown.toFloat() / NEXT_COUNTDOWN)
    }

    /** Saut automatique selon les réglages : jamais pour un segment déduit ou pas assez sûr. */
    fun autoSkip(s: SkipSegment, intro: Boolean, recap: Boolean): Boolean {
        if (s.inferred || !confident(s, AUTO_MIN_CONFIDENCE)) return false
        return when (s.kind) {
            SkipKind.Intro -> intro
            SkipKind.Recap -> recap
            else -> false
        }
    }

    /** Repères de la barre : seulement ce que le lecteur retient (un générique écarté n'y apparaît pas). */
    fun marks(segments: List<SkipSegment>, duration: Double): List<SeekMark> {
        if (!(duration > 0)) return emptyList()
        return segments.filter { if (it.kind == SkipKind.Credits) validCredits(it, duration) else confident(it) }
            .map { SeekMark(it.kind, (it.startSec / duration).toFloat().coerceIn(0f, 1f), (it.endSec / duration).toFloat().coerceIn(0f, 1f)) }
    }

    /** Libellé du bouton : « Passer l'intro », ou « Passer l'intro ? » pour un segment déduit. */
    fun label(s: SkipSegment): String {
        val p = PlayerTexts.current
        val base = when (s.kind) {
            SkipKind.Intro -> p.skipIntro
            SkipKind.Recap -> p.skipRecap
            SkipKind.Credits -> p.skipCredits
            SkipKind.PostCredits -> p.skipPostCredits
            SkipKind.Preview -> p.skipPreview
        }
        return if (s.inferred) "$base ?" else base
    }

    private val introRe = Regex("""(^| )(opening credits|title sequence|generique d ouverture|generique de debut|generique debut|ouverture|opening|introduction|intro|theme song)( |$)|^op( ?\d+)?$""")
    private val creditsRe = Regex("""(^| )(end credits|ending credits|closing credits|generique de fin|generique fin|ending|outro|credits|end titles)( |$)|^ed( ?\d+)?$""")
    private val previewRe = Regex("""(^| )(preview|previews|next episode|next time|coming up|prochain episode|episode suivant|a suivre|prochainement|teaser)( |$)""")
    private val recapRe = Regex("""(^| )(recap|resume|previously|precedemment|dans les episodes precedents|last time|summary)( |$)""")

    /** Type d'un titre de chapitre ; `null` pour « Chapitre 3 », prologue… ; « Générique » seul : selon sa place. */
    fun classify(title: String, startSec: Double, duration: Double): SkipKind? {
        val text = TextNorm.fold(title).replace(Regex("[^a-z0-9]+"), " ").trim()
        return when {
            text.isEmpty() -> null
            previewRe.containsMatchIn(text) -> SkipKind.Preview
            recapRe.containsMatchIn(text) -> SkipKind.Recap
            introRe.containsMatchIn(text) -> SkipKind.Intro
            creditsRe.containsMatchIn(text) -> SkipKind.Credits
            text == "generique" -> if (duration > 0 && startSec > duration * 0.5) SkipKind.Credits else SkipKind.Intro
            else -> null
        }
    }

    /** Segments tirés des chapitres nommés du fichier : le premier de chaque type, 5 s au moins, bornés à la durée. */
    fun fromChapters(chapters: List<MediaChapter>, duration: Double): List<SkipSegment> {
        val sorted = chapters.sortedBy { it.startSec }
        val seen = HashSet<SkipKind>()
        return sorted.mapIndexedNotNull { i, c ->
            val kind = classify(c.title, c.startSec, duration) ?: return@mapIndexedNotNull null
            val end = minOf(sorted.getOrNull(i + 1)?.startSec ?: duration, if (duration > 0) duration else Double.MAX_VALUE)
            if (kind in seen || end - c.startSec < 5) return@mapIndexedNotNull null
            seen += kind
            SkipSegment(kind, c.startSec, end, confidence = FILE_CONFIDENCE)
        }
    }

    /** Repères prioritaires ([own] : posés à la main, puis ceux du fichier) d'abord ; les autres types des bases restent. */
    fun merge(own: List<SkipSegment>, other: List<SkipSegment>): List<SkipSegment> {
        val kinds = own.map { it.kind }.toSet()
        return (own + other.filter { it.kind !in kinds }).sortedBy { it.startSec }
    }
}

/** Plage du marquage à la main (apps/web/src/player/segmentMark.ts). */
data class MarkRange(val start: Double, val end: Double) {
    val valid: Boolean get() = end - start >= MarkTool.MIN - 1e-6
}

object MarkTool {
    const val MIN = 3.0
    private const val SPAN = 30.0

    /** Plage de départ : de la position à +30 s, bornée à la durée. */
    fun initial(time: Double, duration: Double): MarkRange {
        if (duration <= MIN) return MarkRange(0.0, maxOf(MIN, duration))
        val start = (if (time.isFinite()) time else 0.0).coerceIn(0.0, duration - MIN)
        return MarkRange(start, minOf(duration, start + SPAN))
    }

    /** Déplace une poignée en gardant 3 s au moins et la plage dans la durée ; l'autre poignée ne bouge pas. */
    fun move(range: MarkRange, startHandle: Boolean, t: Double, duration: Double): MarkRange {
        if (duration <= 0 || !t.isFinite()) return range
        return if (startHandle) range.copy(start = t.coerceIn(0.0, maxOf(0.0, range.end - MIN)))
        else range.copy(end = t.coerceIn(minOf(duration, range.start + MIN), duration))
    }

    /** Type proposé : générique dans le dernier quart, sinon intro. */
    fun guess(range: MarkRange, duration: Double): SkipKind = if (duration > 0 && range.start >= duration * 0.75) SkipKind.Credits else SkipKind.Intro
}
