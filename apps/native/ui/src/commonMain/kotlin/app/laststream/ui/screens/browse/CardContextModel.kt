package app.laststream.ui.screens.browse

import androidx.compose.runtime.Immutable
import androidx.compose.runtime.Stable
import app.laststream.core.api.API_BASE
import app.laststream.core.i18n.Strings
import app.laststream.core.model.MediaType
import app.laststream.core.model.TitleSummary
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/** Cible ouverte par le menu contextuel d'une carte (clic droit, appui long, touche Menu / Maj+F10, bouton « … »). */
@Immutable
data class CardContextTarget(
    val title: TitleSummary,
    val inContinue: Boolean = false,
    val rowTitle: String? = null,
)

/** Identifiants d'actions du menu contextuel (parité apps/web/src/ui/ctxmenu.ts). */
enum class CardContextActionId {
    Play,
    Resume,
    Restart,
    ToggleMyList,
    ToggleWatched,
    Download,
    Share,
    WhyThisTitle,
    WatchWith,
    ToggleHidden,
    RemoveFromContinue,
}

/** Entrée affichée dans le menu contextuel d'une carte. */
@Immutable
data class CardContextAction(
    val id: CardContextActionId,
    val label: String,
    val selected: Boolean = false,
    val destructive: Boolean = false,
)

/** État connu du titre pour construire la liste d'actions du menu contextuel. */
@Immutable
data class CardContextFlags(
    val inMyList: Boolean = false,
    val watched: Boolean = false,
    val hidden: Boolean = false,
    val kidProfile: Boolean = false,
    val canDownload: Boolean = true,
)

/** Explication « Pourquoi ce titre ? » affichée depuis le menu contextuel. */
@Immutable
data class WhyTitleExplanation(
    val title: String,
    val reasons: List<String>,
)

/**
 * Logique pure du menu contextuel des cartes (parité `ctxmenu.ts` / `tileActions.ts`) :
 * construction des actions selon le contexte, explication « Pourquoi ce titre ? », lien de partage.
 */
object CardContextLogic {
    fun titleKey(title: TitleSummary): String =
        "${if (title.type == MediaType.Series) "tv" else "movie"}:${title.id}"

    fun hasResume(target: CardContextTarget): Boolean =
        target.inContinue || (target.title.progress ?: 0f) > 0f || (target.title.resumePositionSec ?: 0.0) > 0.0

    fun buildActions(
        target: CardContextTarget,
        flags: CardContextFlags,
        en: Boolean = Strings.current.code == "en",
    ): List<CardContextAction> = buildList {
        addPlaybackActions(target, en)
        addLibraryActions(target.title.type == MediaType.Series, flags, en)
        addSocialAndFilterActions(target, flags, en)
    }

    private fun MutableList<CardContextAction>.addPlaybackActions(target: CardContextTarget, en: Boolean) {
        if (hasResume(target)) {
            add(CardContextAction(CardContextActionId.Resume, label("Reprendre", "Resume", en)))
            add(CardContextAction(CardContextActionId.Restart, label("Recommencer depuis le début", "Start from beginning", en)))
        } else {
            add(CardContextAction(CardContextActionId.Play, label("Lire", "Play", en)))
        }
    }

    private fun MutableList<CardContextAction>.addLibraryActions(isSeries: Boolean, flags: CardContextFlags, en: Boolean) {
        val listLabel = if (flags.inMyList) label("Retirer de Ma liste", "Remove from My List", en) else label("Ajouter à Ma liste", "Add to My List", en)
        add(CardContextAction(CardContextActionId.ToggleMyList, listLabel, selected = flags.inMyList))
        add(CardContextAction(CardContextActionId.ToggleWatched, watchedLabel(isSeries, flags.watched, en), selected = flags.watched))
        if (!flags.kidProfile && flags.canDownload) {
            add(CardContextAction(CardContextActionId.Download, label("Télécharger", "Download", en)))
        }
    }

    private fun MutableList<CardContextAction>.addSocialAndFilterActions(
        target: CardContextTarget,
        flags: CardContextFlags,
        en: Boolean,
    ) {
        if (!flags.kidProfile) {
            add(CardContextAction(CardContextActionId.Share, label("Partager", "Share", en)))
        }
        add(CardContextAction(CardContextActionId.WhyThisTitle, label("Pourquoi ce titre ?", "Why this title?", en)))
        if (!flags.kidProfile) {
            add(CardContextAction(CardContextActionId.WatchWith, label("Regarder avec…", "Watch with…", en)))
            val hideLabel = if (flags.hidden) label("Réafficher ce titre", "Show this title again", en) else label("Masquer ce titre", "Hide this title", en)
            add(CardContextAction(CardContextActionId.ToggleHidden, hideLabel, selected = flags.hidden, destructive = !flags.hidden))
        }
        if (target.inContinue) {
            add(CardContextAction(CardContextActionId.RemoveFromContinue, label("Retirer de « Reprendre »", "Remove from Continue Watching", en), destructive = true))
        }
    }

    fun whyThisTitle(
        target: CardContextTarget,
        en: Boolean = Strings.current.code == "en",
    ): WhyTitleExplanation {
        val reasons = listOfNotNull(
            rowReason(target.rowTitle, en),
            catalogReason(target.title, en),
            ratingReason(target.title.rating, en),
            resumeReason(target, en),
        )
        return WhyTitleExplanation(title = target.title.title, reasons = reasons)
    }

    private fun rowReason(rowTitle: String?, en: Boolean): String? =
        rowTitle?.takeIf { it.isNotBlank() }?.let { r -> if (en) "Featured in \"$r\"." else "Proposé dans la rangée « $r »." }

    private fun catalogReason(t: TitleSummary, en: Boolean): String {
        val kind = if (t.type == MediaType.Series) label("Série", "Series", en) else label("Film", "Movie", en)
        val yearPart = t.year?.let { " ($it)" }.orEmpty()
        return if (en) "$kind$yearPart from the active catalog." else "$kind$yearPart issu du catalogue actif."
    }

    private fun ratingReason(rating: Double?, en: Boolean): String? =
        rating?.takeIf { it > 0.0 }?.let { score ->
            val formatted = formatScore(score)
            if (en) "Audience rating: ★ $formatted / 10." else "Note du public : ★ $formatted / 10."
        }

    private fun resumeReason(target: CardContextTarget, en: Boolean): String? =
        if (hasResume(target)) label("Lecture déjà entamée sur ce profil.", "Playback already started on this profile.", en) else null

    fun shareUrl(title: TitleSummary): String {
        val segment = if (title.type == MediaType.Series) "tv" else "movie"
        return "$API_BASE/#/$segment/${title.id}"
    }

    private fun watchedLabel(isSeries: Boolean, watched: Boolean, en: Boolean): String = when {
        isSeries && watched -> label("Marquer la série non vue", "Mark series unwatched", en)
        isSeries -> label("Marquer la série vue", "Mark series watched", en)
        watched -> label("Marquer non vu", "Mark unwatched", en)
        else -> label("Marquer vu", "Mark watched", en)
    }

    private fun label(fr: String, enText: String, en: Boolean): String = if (en) enText else fr
}

/**
 * Hôte d'état du menu contextuel des cartes.
 * L'état vit dans un [StateFlow] collecté uniquement dans le calque du menu : zéro recomposition des cartes ou
 * des rangées pendant la navigation au clavier / télécommande (`UiFluidityTest`).
 */
@Stable
class CardContextHost {
    private val _target = MutableStateFlow<CardContextTarget?>(null)
    val target: StateFlow<CardContextTarget?> = _target.asStateFlow()

    private val _why = MutableStateFlow<WhyTitleExplanation?>(null)
    val why: StateFlow<WhyTitleExplanation?> = _why.asStateFlow()

    fun open(title: TitleSummary, inContinue: Boolean = false, rowTitle: String? = null) {
        _why.value = null
        _target.value = CardContextTarget(title, inContinue, rowTitle)
    }

    fun showWhy(explanation: WhyTitleExplanation) {
        _target.value = null
        _why.value = explanation
    }

    fun dismiss() {
        _target.value = null
        _why.value = null
    }
}
