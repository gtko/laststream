package app.laststream.ui.screens.player

import app.laststream.core.i18n.PlayerTexts
import app.laststream.core.model.SkipKind
import app.laststream.core.model.SkipSegment
import app.laststream.ui.screens.detail.tx

/** Texte du cadre d'aperçu de la barre (`.lp-hover`) : nom du chapitre ou du segment, réplique, chapitre éclairé. */
data class SeekLabel(val name: String?, val quote: String?, val from: Float = 0f, val to: Float = 0f)

/**
 * Cadre d'aperçu au survol de la barre (showHover de ui.ts) : à la fraction survolée, le chapitre (titre, « Scène n »,
 * réplique) prime sur le segment (Intro, Récap, Générique…). Pur, testé.
 */
object SeekHover {
    fun kindLabel(k: SkipKind): String = PlayerTexts.current.let { p ->
        when (k) {
            SkipKind.Intro -> p.intro
            SkipKind.Recap -> p.recap
            SkipKind.Credits -> p.credits
            SkipKind.PostCredits -> tx("Scène post-générique", "Post-credits scene")
            SkipKind.Preview -> tx("Aperçu", "Preview")
        }
    }

    fun chapterName(c: AutoChapter): String = c.kind?.let(::kindLabel) ?: c.title ?: PlayerTexts.current.sceneN.replace("{n}", c.n.toString())

    fun labelAt(f: Float, duration: Double, chapters: List<AutoChapter>, segments: List<SkipSegment>): SeekLabel {
        if (duration <= 0 || !duration.isFinite()) return SeekLabel(null, null)
        val t = f.coerceIn(0f, 1f) * duration
        val chap = chapters.firstOrNull { t >= it.start && t < it.end } ?: chapters.lastOrNull()?.takeIf { f >= 1f }
        if (chap != null) return SeekLabel(chapterName(chap), chap.quote, (chap.start / duration).toFloat(), (chap.end / duration).toFloat().coerceAtMost(1f))
        val seg = segments.firstOrNull { t >= it.startSec && t <= it.endSec }
        return SeekLabel(seg?.let { kindLabel(it.kind) }, null)
    }

    /** Abscisse du cadre, centré sur le pointeur mais gardé dans la barre ([clampTooltip] du web). */
    fun clampX(x: Float, width: Float, box: Float): Float {
        if (width <= 0) return 0f
        val half = box / 2
        return if (box >= width) width / 2 else x.coerceIn(half, width - half)
    }

    /** Fraction lue : celle du glisser en cours, sinon la position. */
    fun played(pos: Double, duration: Double, drag: Float = -1f): Float = when {
        drag >= 0f -> drag
        duration > 0 -> (pos / duration).toFloat().coerceIn(0f, 1f)
        else -> 0f
    }

    /** Fraction en mémoire tampon (position + avance). */
    fun buffered(pos: Double, ahead: Double, duration: Double): Float = if (duration > 0) ((pos + ahead) / duration).toFloat().coerceIn(0f, 1f) else 0f

    /** Pastille : cachée au repos, agrandie au focus TV. */
    fun thumbScale(lit: Boolean, tvFocus: Boolean): Float = if (!lit) 0f else if (tvFocus) 1.5f else 1f
}
