package app.laststream.ui.screens.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.laststream.core.model.ReferralTicket
import app.laststream.core.repo.ConnectionsRepository
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.screens.auth.errorText
import app.laststream.ui.screens.detail.tx
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/**
 * Billets de parrainage (invites.ts du web) : chaque compte a ses billets ; un billet libre reçoit un mot, puis son lien
 * part (valable 14 jours) ; utilisé, il affiche le nom du filleul. Les coups de cœur se choisissent dans l'app web.
 */
@Composable
internal fun ReferralCard() {
    val connections = LocalAppGraph.current.connections
    var tickets by remember { mutableStateOf<List<ReferralTicket>>(emptyList()) }
    var reload by remember { mutableIntStateOf(0) }
    var open by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(reload) { tickets = runCatching { connections.referrals() }.getOrDefault(emptyList()) }
    if (tickets.isEmpty()) return
    SettingsCard(
        tx("Billets de parrainage", "Referral tickets"),
        tx("Invite tes proches avec un billet personnel. Chaque billet ne sert qu’une fois ; ton filleul pourra devenir ton ami en un clic.", "Invite people close to you with a personal ticket. Each ticket works once; your guest can become your friend in one click."),
    ) {
        tickets.forEachIndexed { i, t ->
            TicketRow(t, first = i == 0, opened = open == t.id, onToggle = { open = if (open == t.id) null else t.id }) { reload++ }
        }
    }
}

/** Ligne d'un billet ; un billet libre ou envoyé s'ouvre sur son lien et son mot. */
@Composable
private fun TicketRow(t: ReferralTicket, first: Boolean, opened: Boolean, onToggle: () -> Unit, onChange: () -> Unit) {
    val usable = t.state == "free" || t.state == "sent"
    SettingRow(tx("Billet n° ${t.number}", "Ticket #${t.number}"), ticketLine(t), first = first) {
        if (usable) SettingAction(if (opened) tx("Fermer", "Close") else tx("Ouvrir", "Open"), onToggle)
    }
    if (opened && usable) TicketPanel(LocalAppGraph.current.connections, t, onChange)
}

/** État du billet en clair. */
internal fun ticketLine(t: ReferralTicket): String = when (t.state) {
    "used" -> tx("Utilisé par ${t.invitee ?: "—"}", "Used by ${t.invitee ?: "—"}")
    "revoked" -> tx("Révoqué par l’administration", "Revoked by the administration")
    "sent" -> t.expiresAt?.let { tx("Envoyé · valable jusqu’au ${it.take(10)}", "Sent · valid until ${it.take(10)}") } ?: tx("Envoyé", "Sent")
    else -> tx("Disponible", "Available")
}

/** Billet ouvert : lien à envoyer, mot du parrain, envoyé ou remis libre, régénéré. */
@Composable
private fun TicketPanel(connections: ConnectionsRepository, t: ReferralTicket, onChange: () -> Unit) {
    val scope = rememberCoroutineScope()
    val message = rememberTextFieldState(t.message.orEmpty())
    val link = rememberTextFieldState(t.url)
    LaunchedEffect(t.url) { if (link.text.toString() != t.url) link.setTextAndPlaceCursorAtEnd(t.url) }
    var msg by remember { mutableStateOf<Pair<String, Boolean>?>(null) }
    val report = { r: Result<*>, ok: String -> msg = if (r.isSuccess) ok to false else errorText(r.exceptionOrNull()) to true; onChange() }
    Column(Modifier.padding(vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        SettingTextField(tx("Lien à envoyer", "Link to send"), link)
        SettingTextField(tx("Ton mot (280 caractères au plus)", "Your note (280 characters at most)"), message)
        TicketActions(t, connections, scope, report) { message.text.toString() }
        msg?.let { SettingMessage(it.first, it.second) }
    }
}

/** Boutons d'un billet ouvert : enregistrer le mot, envoyé ou remis disponible, nouveau lien. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TicketActions(t: ReferralTicket, connections: ConnectionsRepository, scope: CoroutineScope, report: (Result<*>, String) -> Unit, message: () -> String) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        SettingAction(tx("Enregistrer le mot", "Save the note"), {
            scope.launch { report(connections.updateReferralMessage(t.id, message()), tx("Mot enregistré.", "Note saved.")) }
        })
        if (t.state == "free") SettingAction(tx("Marquer comme envoyé", "Mark as sent"), {
            scope.launch { report(connections.markReferralSent(t.id, true), tx("Billet envoyé : valable 14 jours.", "Ticket sent: valid for 14 days.")) }
        }, kind = LsButtonKind.Primary)
        else SettingAction(tx("Remettre disponible", "Make available again"), {
            scope.launch { report(connections.markReferralSent(t.id, false), tx("Billet de nouveau disponible.", "Ticket available again.")) }
        })
        SettingAction(tx("Nouveau lien", "New link"), {
            scope.launch { report(connections.regenerateReferral(t.id), tx("Nouveau lien : l’ancien ne marche plus.", "New link: the old one no longer works.")) }
        })
    }
}
