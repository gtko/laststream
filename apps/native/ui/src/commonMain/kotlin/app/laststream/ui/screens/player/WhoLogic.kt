package app.laststream.ui.screens.player

import app.laststream.core.i18n.WhoStrings
import app.laststream.core.i18n.fill
import app.laststream.core.model.CastMember
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.faces.CastFace
import app.laststream.core.model.faces.FaceAnalysis
import app.laststream.core.model.faces.FaceEvent
import app.laststream.core.model.faces.FaceMatch
import app.laststream.core.model.faces.FaceTitle
import kotlin.math.abs
import kotlin.math.roundToInt

/**
 * Règles de « Qui est à l'écran ? » au lecteur (web : player/sessionWho.ts) : quand analyser, quand refermer, textes d'état.
 * Sans état ni effet, testé à part.
 */
internal object WhoLogic {
    /** Analyse automatique quand la pause dure au moins ce temps (web : 300 ms). */
    const val PAUSE_DELAY_MS = 300L
    /** Abandon d'une analyse trop longue (web : 45 s). */
    const val TIMEOUT_MS = 45_000L
    /** Empreintes du casting calculées d'avance après ce temps de lecture (rien n'est affiché). */
    const val WARM_AFTER_MS = 8_000L
    /** Un déplacement de la lecture au-delà de ce saut referme l'analyse (l'image a changé). */
    const val SEEK_CLOSE_SEC = 0.5
    /** Largeur de l'image capturée pour l'analyse. */
    const val FRAME_WIDTH = 1280
    /** Réglage « Analyser à la pause » (activé par défaut, comme le web). */
    const val AUTO_KEY = "laststream.player.whoAuto"

    /** La reconnaissance est possible : moteur branché, capture d'image du lecteur, appareil assez puissant. */
    fun available(lowEnd: Boolean, supported: Boolean, capture: Boolean) = !lowEnd && supported && capture

    /** Analyse automatique à la pause. */
    fun autoAllowed(enabled: Boolean, lowEnd: Boolean, supported: Boolean, capture: Boolean) = enabled && available(lowEnd, supported, capture)

    /** Le réglage enregistré : tout sauf « 0 » vaut oui. */
    fun autoEnabled(stored: String?) = stored != "0"

    /** L'analyse ouverte doit se refermer : lecture reprise, ou image déplacée de plus de [SEEK_CLOSE_SEC]. */
    fun closes(openedAt: Double, position: Double, paused: Boolean) = !paused || abs(position - openedAt) > SEEK_CLOSE_SEC

    /** Titre lu pour le dépôt : type TMDB, identifiant, épisode et casting de la fiche (avec photo). */
    fun title(req: PlayRequest, cast: List<CastMember>, animated: Boolean = false) = FaceTitle(
        type = if (req.title.type == MediaType.Series) "tv" else "movie",
        id = req.title.id,
        season = req.season,
        episode = req.episode,
        cast = cast.filter { it.photoUrl != null }.map { CastFace(it.id, it.name, it.character.orEmpty(), it.photoUrl) },
        animated = animated,
        name = req.title.title,
    )

    /** Dessin animé (genre TMDB « Animation ») : les visages dessinés ne se reconnaissent pas. */
    fun animated(genres: List<String>) = genres.any { it.equals("Animation", ignoreCase = true) || it.equals("Animação", ignoreCase = true) }

    /** Texte d'état pendant l'analyse, selon l'étape. */
    fun status(s: WhoStrings, event: FaceEvent?, downloadBytes: Long): String = when (event) {
        is FaceEvent.Download -> if (event.total > 0 && event.done > 0) fill(s.preparingPct, "pct" to percent(event.done, event.total))
        else fill(s.preparing, "mb" to megabytes(downloadBytes))
        is FaceEvent.Comparing -> fill(s.comparing, "done" to event.done, "total" to event.total)
        FaceEvent.Refining -> s.refining
        FaceEvent.Characters -> s.lookingChars
        is FaceEvent.PreparingCharacters -> fill(s.preparingChars, "done" to event.done, "total" to event.total)
        is FaceEvent.Spotted, null -> s.looking
    }

    /** Ligne d'état après l'analyse. */
    fun summary(s: WhoStrings, a: FaceAnalysis): String = when {
        !a.characters -> s.summary(a.named, a.matches.count { it.person == null || it.likely })
        a.named > 0 -> fill(s.charsRecognized, "n" to a.named)
        else -> s.animatedNone
    }

    /**
     * Personnages et voix du casting montrés sous l'analyse d'un dessin animé sans personnage reconnu : rangés du plus au
     * moins ressemblant à l'image si l'analyse l'a pu (web : `castList` trié par `ranking`).
     */
    fun animatedCast(cast: List<CastMember>, a: FaceAnalysis?): List<CastMember> {
        val order = a?.ranking.orEmpty().mapIndexed { i, p -> p.id to i }.toMap()
        return if (order.isEmpty()) cast else cast.sortedBy { order[it.id] ?: Int.MAX_VALUE }
    }

    /** Analyse automatique (à la pause) qui n'a rien à montrer : elle se referme seule (web : `if (h.auto) close()`). */
    fun autoCloses(a: FaceAnalysis?): Boolean = a == null || if (a.characters) a.named == 0 else a.matches.isEmpty()

    /** Liste des personnages montrée : dessin animé, analyse finie ou non, sans personnage reconnu. */
    fun showsCast(animated: Boolean, a: FaceAnalysis?) = animated && (a == null || a.named == 0)

    /** Pourcentage entier, borné de 0 à 100. */
    fun percent(done: Long, total: Long): Int = if (total <= 0) 0 else ((done * 100.0 / total).roundToInt()).coerceIn(0, 100)

    /** Taille annoncée en mégaoctets, arrondie (au moins 1). */
    fun megabytes(bytes: Long): Int = ((bytes / 1_000_000.0).roundToInt()).coerceAtLeast(1)

    /** Étiquette sous un cadre : nom (avec le score si seulement probable), « De profil » ou « Non identifié ». */
    fun tag(s: WhoStrings, m: FaceMatch): String = when {
        m.person != null && m.likely -> "${m.person!!.name} · ${m.likeness} %"
        m.person != null -> m.person!!.name
        m.profile -> s.profile
        else -> s.unknown
    }

    /** Acteur choisi à la main pour un visage : il devient son nom sûr, retiré des autres visages. */
    fun chosen(a: FaceAnalysis, index: Int, person: CastFace): FaceAnalysis {
        val updated = a.matches.mapIndexed { i, m ->
            when {
                i == index -> m.copy(person = person, likely = false)
                m.person?.id == person.id -> m.copy(person = null, likely = false)
                else -> m
            }
        }
        return a.copy(matches = updated)
    }

    /** Visage voisin dans l'ordre de gauche à droite, en boucle. */
    fun step(index: Int, by: Int, count: Int): Int = if (count <= 0) 0 else ((index + by) % count + count) % count
}
