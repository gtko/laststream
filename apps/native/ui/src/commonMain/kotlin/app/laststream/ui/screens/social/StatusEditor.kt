package app.laststream.ui.screens.social

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.SocialStrings
import app.laststream.core.model.CustomStatus
import app.laststream.core.model.STATUS_EMOJIS
import app.laststream.core.model.STATUS_TEXT_MAX
import app.laststream.core.model.StatusExpiry
import app.laststream.core.model.activeCustomStatus
import app.laststream.core.model.customStatusOf
import app.laststream.core.model.statusExpiryAt
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsChip
import app.laststream.ui.design.LsDialog
import app.laststream.ui.design.LsText
import app.laststream.ui.nav.LocalAppGraph
import kotlinx.coroutines.launch

/**
 * Saisie de l'éditeur de statut : emoji, échéance choisie ([keepUntil] : échéance déjà posée, conservée tant qu'on n'en
 * choisit pas d'autre), statut présent au départ, envoi en cours et échec.
 */
@Stable
class StatusDraft(initial: CustomStatus?) {
    var emoji by mutableStateOf(initial?.emoji.orEmpty())
    var expiry by mutableStateOf<StatusExpiry?>(if (initial?.expiresAt != null) null else StatusExpiry.Never)
    val keepUntil: Long? = initial?.expiresAt
    val hadStatus = initial != null
    var busy by mutableStateOf(false)
    var failed by mutableStateOf(false)

    /** Statut à envoyer pour le texte saisi, null pour l'effacer (`customStatusOf` de socialProfileModel.ts). */
    fun toStatus(text: String, now: Long, offsetMin: Int): CustomStatus? {
        val at = expiry?.let { statusExpiryAt(it, now, offsetMin) } ?: keepUntil?.takeIf { expiry == null }
        return customStatusOf(emoji, text, at)
    }
}

/** Libellé d'une échéance (`EXPIRIES`). */
fun expiryLabel(e: StatusExpiry, s: SocialStrings): String = when (e) {
    StatusExpiry.FourHours -> s.in4h
    StatusExpiry.Tonight -> s.tonightLower
    StatusExpiry.Never -> s.never
}

/**
 * Éditeur du statut personnalisé (socialStatusEditor.ts) : emoji, texte (60 caractères), échéance d'effacement (dans 4 h,
 * ce soir, jamais), « Effacer le statut » et « Enregistrer ». Le statut actuel est pré-rempli.
 */
@Composable
fun StatusEditorDialog(visible: Boolean, current: CustomStatus?, onDismiss: () -> Unit) {
    val s = SocialStrings.current
    val graph = LocalAppGraph.current
    val scope = rememberCoroutineScope()
    val initial = activeCustomStatus(current, nowMs())
    val draft = remember(visible, initial) { StatusDraft(initial) }
    val text = rememberTextFieldState()
    LaunchedEffect(visible, initial) { if (visible) text.setTextAndPlaceCursorAtEnd(initial?.text.orEmpty()) }
    val send = { status: CustomStatus? ->
        if (!draft.busy) {
            draft.busy = true
            scope.launch {
                graph.social.setCustomStatus(status).onSuccess { onDismiss() }.onFailure { draft.failed = true }
                draft.busy = false
            }
        }
        Unit
    }
    LsDialog(visible, onDismiss, title = s.myStatus, maxWidth = 420.dp) {
        StatusFields(draft, text)
        if (draft.failed) LsText(s.errGeneric, style = LocalLsType.current.bodySmall, color = LocalLsColors.current.dangerText)
        Row(Modifier.fillMaxWidth().padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            if (draft.hadStatus) LsButton(s.clearStatus, { send(null) }, kind = LsButtonKind.Ghost, enabled = !draft.busy)
            Spacer(Modifier.weight(1f))
            LsButton(s.cancel, onDismiss, kind = LsButtonKind.Ghost)
            LsButton(s.save, { send(draft.toStatus(text.text.toString(), nowMs(), offsetAt(nowMs()))) }, enabled = !draft.busy)
        }
    }
}

/** Emoji, texte et échéance. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun StatusFields(draft: StatusDraft, text: TextFieldState) {
    val s = SocialStrings.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        FormField(s.customStatus) {
            SocialField(text, s.statusPlaceholder, Modifier.fillMaxWidth())
            val n = text.text.codePointCount()
            LsText("$n / $STATUS_TEXT_MAX", style = type.cardMeta, color = if (n > STATUS_TEXT_MAX) colors.dangerText else colors.dim)
        }
        FormField(s.chooseEmoji) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                LsChip(s.noEmoji, draft.emoji.isEmpty(), { draft.emoji = "" })
                STATUS_EMOJIS.forEach { e -> LsChip(e, draft.emoji == e, { draft.emoji = e }) }
            }
        }
        FormField(s.clearAfter) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                StatusExpiry.entries.forEach { e -> LsChip(expiryLabel(e, s), draft.expiry == e, { draft.expiry = e }) }
            }
        }
    }
}

/** Nombre de caractères (points de code) d'un texte saisi. */
internal fun CharSequence.codePointCount(): Int {
    var n = 0
    var i = 0
    while (i < length) {
        i += if (this[i].isHighSurrogate() && i + 1 < length && this[i + 1].isLowSurrogate()) 2 else 1
        n++
    }
    return n
}
