package app.laststream.ui.screens.detail

import androidx.compose.ui.graphics.Color
import app.laststream.core.i18n.UiStrings
import app.laststream.core.model.Episode
import app.laststream.core.model.MediaType
import app.laststream.core.model.Season
import app.laststream.core.model.TitleDetail
import app.laststream.core.model.TitleSummary
import kotlin.math.roundToInt

/** Ce que lit le bouton principal : le film, ou l'épisode à suivre d'une série, et où reprendre. */
data class PlayTarget(val season: Int?, val episode: Int?, val resume: Boolean, val startSec: Double)

/** Logique de la fiche (ui/fiche.ts du web), sans Compose : testée. */
object DetailModel {
    /** Secondes restantes d'un film entamé, null sinon. */
    fun resumeLeft(detail: TitleDetail, resume: TitleSummary?, movieResume: Double?): Double? {
        if (detail.summary.type != MediaType.Movie) return null
        val pos = movieResume ?: resume?.resumePositionSec ?: return null
        if (pos <= 0) return null
        val p = resume?.progress
        val duration = if (p != null && p > 0.01f) pos / p else (detail.runtimeMin ?: return null) * 60.0
        return (duration - pos).takeIf { it > 0 }
    }

    /** Part vue de l'élément que reprend le bouton principal (barre de reprise), null sinon. */
    fun resumeFraction(detail: TitleDetail, resume: TitleSummary?, target: PlayTarget): Float? {
        if (!target.resume) return null
        if (detail.summary.type == MediaType.Series && (resume?.resumeSeason != target.season || resume?.resumeEpisode != target.episode)) return null
        return resume?.progress?.coerceIn(0.01f, 0.99f)
    }

    /** Saisons à proposer (la saison 0 « Bonus » en dernier, comme TMDB la range en premier). */
    fun orderedSeasons(seasons: List<Season>): List<Season> = seasons.filter { it.number > 0 } + seasons.filter { it.number <= 0 }

    /** Saison ouverte à l'arrivée : celle de la reprise, sinon la première saison numérotée. */
    fun initialSeason(detail: TitleDetail, resume: TitleSummary?): Int? {
        val seasons = orderedSeasons(detail.seasons)
        if (seasons.isEmpty()) return null
        val r = resume?.resumeSeason
        return if (r != null && seasons.any { it.number == r }) r else seasons.first().number
    }

    /**
     * Cible du bouton « Lecture » : série reprise → l'épisode en cours (« Reprendre · S2 É3 ») ; série jamais vue → S1 É1 ;
     * film entamé → reprise à la position enregistrée.
     */
    fun playTarget(detail: TitleDetail, resume: TitleSummary?, resumeSec: Double?): PlayTarget {
        if (detail.summary.type == MediaType.Series) {
            val s = resume?.resumeSeason
            val e = resume?.resumeEpisode
            if (s != null && e != null) return PlayTarget(s, e, true, resume.resumePositionSec ?: 0.0)
            val first = orderedSeasons(detail.seasons).firstOrNull()?.number ?: 1
            return PlayTarget(first, 1, false, 0.0)
        }
        val pos = resumeSec ?: resume?.resumePositionSec
        return if (pos != null && pos > 0) PlayTarget(null, null, true, pos) else PlayTarget(null, null, false, 0.0)
    }

    /** Libellé du bouton principal : « Lecture », « Reprendre », « Lecture S1 É1 », « Reprendre · S2 É3 ». */
    fun playLabel(target: PlayTarget, strings: UiStrings): String {
        val french = strings.code != "en"
        val play = if (french) "Lecture" else strings.play
        if (target.season == null || target.episode == null) return if (target.resume) strings.resume else play
        val code = "S${target.season} " + (if (french) "É" else "E") + target.episode
        return if (target.resume) (if (french) "Reprendre · " else "Resume · ") + code else "$play $code"
    }

    /** Épisode « À suivre » dans la saison affichée : celui de la reprise, sinon le premier non vu. */
    fun nextEpisode(episodes: List<Episode>, target: PlayTarget): Int? {
        if (episodes.isEmpty()) return null
        val season = episodes.first().season
        if (target.season == season && target.episode != null && episodes.any { it.number == target.episode }) return target.episode
        return episodes.firstOrNull { !it.watched }?.number
    }

    /** Éléments de la ligne de méta (`.f-meta`) : année, classification à part, saisons ou durée, genres. */
    fun metaParts(detail: TitleDetail, strings: UiStrings): List<String> {
        val french = strings.code != "en"
        val out = mutableListOf<String>()
        detail.summary.year?.let { out += it.toString() }
        if (detail.summary.type == MediaType.Series) {
            val n = detail.seasons.count { it.number > 0 }
            if (n > 0) out += strings.seasonCount(n)
            detail.runtimeMin?.takeIf { it > 0 }?.let { out += EndTime.formatMinutes(it, french) + if (french) " / épisode" else " / episode" }
        } else {
            detail.runtimeMin?.takeIf { it > 0 }?.let { out += EndTime.formatMinutes(it, french) }
        }
        if (detail.genres.isNotEmpty()) out += detail.genres.take(3).joinToString(" · ")
        return out
    }

    /** Appréciation et couleur d'une note sur 10 (data/ratingSummary.ts). */
    fun scoreLabel(score: Double, french: Boolean): Pair<String, Color> = when {
        score >= 8 -> (if (french) "Excellent" else "Excellent") to TONE_HI
        score >= 7 -> (if (french) "Très bien" else "Very good") to TONE_HI
        score >= 6 -> (if (french) "Bien" else "Good") to TONE_MID
        score >= 5 -> (if (french) "Mitigé" else "Mixed") to TONE_MID
        else -> (if (french) "Décevant" else "Disappointing") to TONE_LO
    }

    /** Note formatée « 7,6 » (français) ou « 7.6 ». */
    fun scoreText(score: Double, french: Boolean): String {
        val v = (score * 10).roundToInt() / 10.0
        val s = if (v % 1.0 == 0.0) "${v.toInt()},0" else v.toString().replace('.', ',')
        return if (french) s else s.replace(',', '.')
    }

    /** Initiales d'une personne sans photo (« Jean Dupont » → « JD »). */
    fun initials(name: String): String = name.split(' ').filter { it.isNotBlank() }.take(2).joinToString("") { it.first().uppercase() }

    /** Durées (s) des épisodes restants de la saison (diffusés, non vus) et avancée du premier, pour l'heure de fin. */
    fun remainingEpisodes(episodes: List<Episode>, today: String, defaultRuntimeMin: Int?): Pair<List<Double>, Double> {
        val lens = mutableListOf<Double>()
        var first = 0.0
        for (e in episodes) {
            if (e.airDate != null && e.airDate!! > today) continue
            if (e.watched) continue
            val min = e.runtimeMin ?: defaultRuntimeMin ?: 0
            if (lens.isEmpty()) first = e.positionSec ?: 0.0
            lens += min * 60.0
        }
        return lens to first
    }

    /** Ligne de méta d'un épisode : durée et date de diffusion (« 48 min · 2024-03-12 » → date courte). */
    fun episodeMeta(e: Episode, french: Boolean): String = listOfNotNull(
        e.runtimeMin?.takeIf { it > 0 }?.let { EndTime.formatMinutes(it, french) },
        e.airDate?.let { shortDate(it, french) },
    ).joinToString(" · ")

    private val MONTHS_FR = listOf("janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc.")
    private val MONTHS_EN = listOf("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")

    /** Date AAAA-MM-JJ en clair : « 12 mars 2024 », « Mar 12, 2024 ». */
    fun shortDate(iso: String, french: Boolean): String {
        val p = iso.take(10).split('-')
        if (p.size != 3) return iso
        val m = p[1].toIntOrNull()?.takeIf { it in 1..12 } ?: return iso
        val d = p[2].toIntOrNull() ?: return iso
        return if (french) "$d ${MONTHS_FR[m - 1]} ${p[0]}" else "${MONTHS_EN[m - 1]} $d, ${p[0]}"
    }

    val TONE_HI = Color(0xFF46D369)
    val TONE_MID = Color(0xFFF5C518)
    val TONE_LO = Color(0xFFFF6B5A)
}
