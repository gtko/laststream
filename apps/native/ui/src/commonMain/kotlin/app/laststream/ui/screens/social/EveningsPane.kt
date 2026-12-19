package app.laststream.ui.screens.social

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.SocialStrings
import app.laststream.core.model.Evening
import app.laststream.core.model.EveningGuest
import app.laststream.core.model.EveningResponse
import app.laststream.core.model.EveningTab
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsText
import app.laststream.ui.shell.FocusMemory
import app.laststream.ui.shell.focusKey

/** Invités montrés sur une carte de soirée ; les suivants sont comptés (eveningCard.ts `GUESTS_SHOWN`). */
private const val GUESTS_SHOWN = 6

/** Actions des cartes de soirée : répondre, ouvrir le salon (hôte), rejoindre le salon, annuler (hôte). */
class EveningActions(
    val onRespond: (Evening, EveningResponse) -> Unit,
    val onOpen: (Evening) -> Unit,
    val onJoin: (String) -> Unit,
    val onCancel: (Evening) -> Unit,
)

/**
 * Carte d'une soirée (eveningCard.ts, evenings.css `.ev-card`) : jour et heure à gauche, pastilles (invitation, annulée,
 * récurrence), titre, résumé, invités avec leur réponse ; à droite Je viens / Peut-être / Refuser, Ouvrir le salon ou
 * Rejoindre ; Annuler la soirée pour l'hôte.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun EveningCard(e: Evening, now: Long, actions: EveningActions, memory: FocusMemory, modifier: Modifier = Modifier) {
    val metrics = LocalLsMetrics.current
    val off = offsetAt(e.startsAt)
    val invite = !e.isHost && !e.cancelled && e.myResponse == EveningResponse.Pending && now < e.startsAt
    val align = if (metrics.isMobile) Alignment.Start else Alignment.End
    Column(modifier.then(eveningBox(e.cancelled, invite)).padding(horizontal = 18.dp, vertical = 16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
            EveningWhenBlock(e, now, off)
            EveningMain(e, invite, off, Modifier.weight(1f))
        }
        FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp, align), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            EveningButtons(e, now, actions, memory)
        }
    }
}

/** Fond et contour de la carte : invitation mise en avant, soirée annulée en pointillés. */
@Composable
private fun eveningBox(cancelled: Boolean, invite: Boolean): Modifier {
    val colors = LocalLsColors.current
    val shape = RoundedCornerShape(16.dp)
    val border = if (invite) colors.accent.copy(alpha = 0.6f) else colors.line
    val bg = if (invite) colors.accent.copy(alpha = 0.1f) else colors.surface
    val box = Modifier.fillMaxWidth().clip(shape).background(bg)
    return if (cancelled) box.dashedBorder(border, 16.dp) else box.border(1.dp, border, shape)
}

/** Jour et heure (`.ev-when`). */
@Composable
private fun EveningWhenBlock(e: Evening, now: Long, off: Int) {
    val s = SocialStrings.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    Column(Modifier.widthIn(min = 64.dp).alpha(if (e.cancelled) 0.65f else 1f), horizontalAlignment = Alignment.CenterHorizontally) {
        LsText(dayLabel(e.startsAt, now, off, s), style = type.chip.copy(fontSize = 12.sp), color = colors.dim, uppercase = true, align = TextAlign.Center)
        LsText(timeLabel(e.startsAt, off, s.isEnglish), style = type.rowTitle.copy(fontSize = 24.sp))
    }
}

/** Pastilles, titre, résumé et invités (`.ev-main`). */
@Composable
private fun EveningMain(e: Evening, invite: Boolean, off: Int, modifier: Modifier) {
    val s = SocialStrings.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val deco = if (e.cancelled) TextDecoration.LineThrough else null
    Column(modifier, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        EveningChips(e, invite, off)
        LsText(e.title, Modifier.alpha(if (e.cancelled) 0.65f else 1f), style = type.rowTitle.copy(fontSize = 18.sp, textDecoration = deco))
        LsText(eveningSummary(e, s), style = type.bodySmall, color = colors.dim)
        if (e.guests.isNotEmpty()) GuestsLine(e.guests)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun EveningChips(e: Evening, invite: Boolean, off: Int) {
    val s = SocialStrings.current
    val colors = LocalLsColors.current
    val rec = recurrenceLabel(e.weeklyInterval, e.startsAt, off, s)
    val chips = listOfNotNull(
        if (invite) Triple(s.invitation, colors.accent, colors.onAccent) else null,
        if (e.cancelled) Triple(s.cancelled, colors.dangerBg, colors.dangerText) else null,
        if (rec.isNotEmpty()) Triple(rec, colors.text.copy(alpha = 0.1f), colors.soft) else null,
    )
    if (chips.isEmpty()) return
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        chips.forEach { (label, bg, fg) ->
            LsText(
                label, Modifier.clip(RoundedCornerShape(999.dp)).background(bg).padding(horizontal = 10.dp, vertical = 4.dp),
                style = LocalLsType.current.chip.copy(fontSize = 12.sp), color = fg, maxLines = 1,
            )
        }
    }
}

/** Invités et leur réponse (`.ev-guests` : ✓ ? × …), « +3 » au-delà de six. */
@Composable
private fun GuestsLine(guests: List<EveningGuest>) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        guests.take(GUESTS_SHOWN).forEach { g ->
            Box(Modifier.size(32.dp)) {
                FriendAvatar(g.name, g.avatarColor, 32.dp, avatar = g.avatar)
                val (glyph, bg) = when (g.response) {
                    EveningResponse.Yes -> "✓" to colors.accent
                    EveningResponse.Maybe -> "?" to colors.surface2
                    EveningResponse.No -> "×" to colors.dangerBg
                    EveningResponse.Pending -> "…" to colors.surface2
                }
                LsText(
                    glyph, Modifier.align(Alignment.BottomEnd).offset(3.dp, 3.dp).size(16.dp).clip(CircleShape).background(bg),
                    style = type.chip.copy(fontSize = 10.sp), align = TextAlign.Center, maxLines = 1,
                )
            }
        }
        if (guests.size > GUESTS_SHOWN) LsText("+${guests.size - GUESTS_SHOWN}", style = type.chip, color = colors.dim)
    }
}

@Composable
private fun EveningButtons(e: Evening, now: Long, actions: EveningActions, memory: FocusMemory) {
    val s = SocialStrings.current
    if (canAnswer(e, now)) {
        listOf(EveningResponse.Yes to s.imComing, EveningResponse.Maybe to s.maybe, EveningResponse.No to s.decline).forEach { (r, label) ->
            LsButton(
                label, { actions.onRespond(e, r) }, Modifier.focusKey(memory, "ev:${e.id}:$r"),
                kind = if (r == EveningResponse.Yes && e.myResponse != EveningResponse.Yes) LsButtonKind.Primary else LsButtonKind.Ghost,
                size = LsButtonSize.Small,
            )
        }
    }
    val party = e.partyId
    when {
        !e.cancelled && party != null -> LsButton(s.joinRoomShort, { actions.onJoin(party) }, Modifier.focusKey(memory, "ev:${e.id}:join"), size = LsButtonSize.Small)
        canOpenRoom(e, now) -> LsButton(s.openRoom, { actions.onOpen(e) }, Modifier.focusKey(memory, "ev:${e.id}:open"), size = LsButtonSize.Small)
    }
    if (e.isHost && !e.cancelled && now < e.startsAt) {
        LsButton(s.cancelEvening, { actions.onCancel(e) }, Modifier.focusKey(memory, "ev:${e.id}:cancel"), kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
    }
}

/** Encadré d'un onglet de soirées vide (eveningsPane.ts). */
@Composable
fun EveningsEmpty(tab: EveningTab, modifier: Modifier = Modifier) {
    val s = SocialStrings.current
    val (title, hint) = when (tab) {
        EveningTab.Tonight -> s.nothingTonight to s.nothingTonightHint
        EveningTab.Upcoming -> s.noUpcoming to s.noUpcomingHint
        EveningTab.Past -> s.noPast to s.noPastHint
    }
    SocialNote(hint, modifier, title = title)
}

/** Panne du chargement des soirées, avec « Réessayer ». */
@Composable
fun EveningsError(onRetry: () -> Unit, modifier: Modifier = Modifier) {
    val s = SocialStrings.current
    SocialNote(s.eveningsError, modifier) {
        LsButton(s.retry, onRetry, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
    }
}

/** Petite marge commune aux boutons ronds du formulaire. */
internal val FormGap = 10.dp

/** Bloc libellé + contenu d'un formulaire (`.evf-field`). */
@Composable
internal fun FormField(label: String, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    Column(modifier.fillMaxWidth().padding(top = 4.dp), verticalArrangement = Arrangement.spacedBy(7.dp)) {
        LsText(label, style = LocalLsType.current.chip.copy(fontSize = 13.sp), color = LocalLsColors.current.soft)
        content()
    }
}
