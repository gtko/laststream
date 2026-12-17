package app.laststream.ui.screens.detail

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.Strings
import app.laststream.core.model.Episode
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsRoundButton
import app.laststream.ui.design.LsText

/**
 * Ce que montrent les boutons de la fiche. `watched` : état « Vu » d'un film (null pour une série : le « vu » se règle par
 * épisode) ; `resumeAt` : « Reprendre à hh:mm » quand une progression existe.
 */
internal data class ActionsModel(
    val label: String,
    val resumeFraction: Float?,
    val resumeLeftMin: Int?,
    val resumeAt: String?,
    val trailerKey: String?,
    val inList: Boolean,
    val watched: Boolean?,
    val following: Boolean,
    val hidden: Boolean = false,
    val vfAlertActive: Boolean = false,
)

internal class ActionsHandlers(
    val onPlay: () -> Unit,
    val onToggleList: () -> Unit,
    val onSources: () -> Unit,
    val onToggleWatched: () -> Unit,
    val onToggleFollow: () -> Unit,
    /** Ouverture du lecteur de bande-annonce intégré ; repli navigateur si null. */
    val onTrailer: (() -> Unit)? = null,
    /** Bouton de téléchargement hors ligne, après Sources (vide si non pris en charge). */
    val downloadSlot: @Composable () -> Unit = {},
    val onShare: (() -> Unit)? = null,
    val onWatchWith: (() -> Unit)? = null,
    val onWhy: (() -> Unit)? = null,
    val onToggleHide: (() -> Unit)? = null,
    val onVfWatch: (() -> Unit)? = null,
)

/**
 * Rangée d'actions unique de la fiche (`.f-actions`, parité Tauri) :
 * Lecture (pastille pleine), Télécharger, Ma liste, Regarder avec…, Partager et menu « ••• » (Plus d'actions).
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun FicheActions(model: ActionsModel, handlers: ActionsHandlers, playFocus: FocusRequester) {
    val mobile = Ls.metrics.isMobile
    val playBtn = @Composable { m: Modifier ->
        LsButton(model.label, handlers.onPlay, m, icon = LsIcons.Play, size = LsButtonSize.Pill, focusRequester = playFocus)
    }
    if (mobile) {
        Column(Modifier.fillMaxWidth().padding(top = 4.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            playBtn(Modifier.fillMaxWidth())
            ResumeBar(model, Modifier.fillMaxWidth())
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                PrimaryRoundActions(model, handlers)
            }
        }
    } else {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            FlowRow(
                Modifier.padding(top = 4.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
                itemVerticalAlignment = Alignment.CenterVertically,
            ) {
                playBtn(Modifier)
                PrimaryRoundActions(model, handlers)
            }
            // Avancement de la reprise sous la rangée, pour garder les boutons sur une ligne.
            ResumeBar(model, Modifier.width(260.dp))
        }
    }
}

/** Boutons ronds de la rangée unique avec infobulles explicites + menu « ••• » pour les actions secondaires. */
@Composable
private fun PrimaryRoundActions(model: ActionsModel, handlers: ActionsHandlers) {
    val s = Strings.current
    var menuOpen by remember { mutableStateOf(false) }
    handlers.downloadSlot()
    LsRoundButton(
        icon = if (model.inList) LsIcons.Check else LsIcons.List,
        onClick = handlers.onToggleList,
        contentDescription = if (model.inList) s.inMyList else s.addToMyList,
        size = 56.dp,
        selected = model.inList,
    )
    handlers.onWatchWith?.let {
        LsRoundButton(LsIcons.Users, it, tx("Regarder avec…", "Watch with…"), size = 56.dp)
    }
    handlers.onShare?.let {
        LsRoundButton(LsIcons.Share, it, tx("Partager", "Share"), size = 56.dp)
    }
    Box {
        LsRoundButton(
            icon = LsIcons.Dots,
            onClick = { menuOpen = !menuOpen },
            contentDescription = tx("Plus d’actions", "More actions"),
            size = 56.dp,
            selected = menuOpen,
        )
        DetailActionsMenu(menuOpen, model, handlers, onDismiss = { menuOpen = false })
    }
}

/** Barre de reprise : progression, « Reprendre à hh:mm » et temps restant. Rien sans progression. */
@Composable
private fun ResumeBar(model: ActionsModel, modifier: Modifier) {
    val fraction = model.resumeFraction ?: return
    val colors = Ls.colors
    Row(modifier.padding(horizontal = 6.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Box(Modifier.weight(1f).height(4.dp).clip(RoundedCornerShape(2.dp)).background(colors.line2)) {
            Box(Modifier.fillMaxWidth(fraction).height(4.dp).clip(RoundedCornerShape(2.dp)).background(colors.accent))
        }
        val text = resumeText(model.resumeAt, model.resumeLeftMin)
        if (text.isNotEmpty()) LsText(text, style = Ls.type.contLeft, color = colors.dim, maxLines = 1)
    }
}

/** « Reprendre à 32:05 · reste 1 h 25 », ou l'une des deux parties, ou vide. */
internal fun resumeText(resumeAt: String?, leftMin: Int?): String {
    val left = leftMin?.let {
        val v = if (it >= 60) EndTime.formatMinutes(it) else "$it min"
        tx("reste $v", "$v left")
    }
    return listOfNotNull(resumeAt, left).joinToString(" · ")
}

/** Actions « vu » de la section épisodes : un épisode (appui long), la saison affichée, la série entière. */
internal class EpisodeWatch(
    val isWatched: (Episode) -> Boolean,
    val onToggle: (Episode) -> Unit,
    val seasonAll: Boolean,
    val onSeason: () -> Unit,
    val seriesAll: Boolean,
    val onSeries: () -> Unit,
)

/** Boutons « saison » et « série » (vu / non vu) et rappel de l'appui long sur un épisode. */
@Composable
internal fun WatchBar(watch: EpisodeWatch) {
    val gutter = Ls.metrics.gutter
    Column(Modifier.padding(horizontal = gutter), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            LsButton(
                if (watch.seasonAll) DetailStrings.seasonUnwatched else DetailStrings.seasonWatched, watch.onSeason,
                kind = LsButtonKind.Ghost, icon = LsIcons.Check,
            )
            LsButton(
                if (watch.seriesAll) DetailStrings.seriesUnwatched else DetailStrings.seriesWatched, watch.onSeries,
                kind = LsButtonKind.Ghost, icon = LsIcons.Check,
            )
        }
        LsText(DetailStrings.episodeHint, style = Ls.type.cardMeta, color = Ls.colors.dim, maxLines = 1)
    }
}
