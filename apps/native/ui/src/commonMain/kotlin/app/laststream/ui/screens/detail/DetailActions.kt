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
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.platform.LocalUriHandler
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

/** Boutons de la fiche (`.f-actions`) : Lecture (pastille pleine), reprise, Bande-annonce, Vu, Ma liste, Suivre, Sources. */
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
                SecondaryActions(model, handlers, Modifier.weight(1f))
            }
        }
    } else {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            FlowRow(
                Modifier.padding(top = 4.dp),
                horizontalArrangement = Arrangement.spacedBy(14.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
                itemVerticalAlignment = Alignment.CenterVertically,
            ) {
                playBtn(Modifier)
                SecondaryActions(model, handlers, Modifier)
            }
            // Avancement de la reprise sous la rangée, pour garder les boutons sur une ligne.
            ResumeBar(model, Modifier.width(260.dp))
        }
    }
}

/** Bande-annonce (si connue), Vu (film), Ma liste, Suivre, Sources. */
@Composable
private fun SecondaryActions(model: ActionsModel, handlers: ActionsHandlers, m: Modifier) {
    val s = Strings.current
    val uri = LocalUriHandler.current
    // Sans bande-annonce connue, le bouton n'est pas affiché (pas de bouton mort).
    model.trailerKey?.let { key ->
        val openTrailer: () -> Unit = handlers.onTrailer ?: { runCatching { uri.openUri(TrailerSelector.watchUrl(key)) } }
        LsButton(s.trailer, openTrailer, m, kind = LsButtonKind.Ghost, icon = LsIcons.Play, size = LsButtonSize.Pill)
    }
    model.watched?.let { on ->
        val text = if (on) DetailStrings.watched else DetailStrings.markWatched
        LsButton(text, handlers.onToggleWatched, m, kind = if (on) LsButtonKind.Primary else LsButtonKind.Ghost, icon = LsIcons.Check, size = LsButtonSize.Pill)
    }
    LsRoundButton(if (model.inList) LsIcons.Check else LsIcons.Plus, handlers.onToggleList, if (model.inList) s.inMyList else s.addToMyList, size = 56.dp, selected = model.inList)
    LsRoundButton(
        if (model.following) LsIcons.BellOn else LsIcons.Bell, handlers.onToggleFollow,
        if (model.following) DetailStrings.unfollow else DetailStrings.follow, size = 56.dp, selected = model.following,
    )
    LsRoundButton(LsIcons.Dots, handlers.onSources, s.sources, size = 56.dp)
    ExtraActions(model, handlers)
    handlers.downloadSlot()
}

@Composable
private fun ExtraActions(model: ActionsModel, handlers: ActionsHandlers) {
    handlers.onShare?.let { LsRoundButton(LsIcons.Share, it, tx("Partager", "Share"), size = 56.dp) }
    handlers.onWatchWith?.let { LsRoundButton(LsIcons.Party, it, tx("Regarder avec…", "Watch with…"), size = 56.dp) }
    handlers.onWhy?.let { LsRoundButton(LsIcons.Info, it, tx("Pourquoi ce titre ?", "Why this title?"), size = 56.dp) }
    handlers.onVfWatch?.let {
        val label = if (model.vfAlertActive) tx("Rappel VF actif", "Dub alert active") else tx("Prévenir quand la VF sort", "Notify when dub releases")
        LsRoundButton(if (model.vfAlertActive) LsIcons.BellOn else LsIcons.Bell, it, label, size = 56.dp, selected = model.vfAlertActive)
    }
    handlers.onToggleHide?.let {
        val label = if (model.hidden) tx("Réafficher ce titre", "Unhide title") else tx("Masquer ce titre", "Hide title")
        LsRoundButton(if (model.hidden) LsIcons.Eye else LsIcons.EyeOff, it, label, size = 56.dp, selected = model.hidden)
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
