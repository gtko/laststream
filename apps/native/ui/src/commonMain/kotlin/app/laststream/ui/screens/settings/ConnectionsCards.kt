package app.laststream.ui.screens.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.laststream.core.model.HouseholdInvite
import app.laststream.core.model.HouseholdLink
import app.laststream.core.model.Profile
import app.laststream.core.model.SyncDeviceCode
import app.laststream.core.model.SyncService
import app.laststream.core.model.SyncState
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsText
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.screens.auth.QrImage
import app.laststream.ui.screens.auth.errorText
import app.laststream.ui.screens.detail.tx
import kotlinx.coroutines.launch

/**
 * Trakt et Simkl (settings-sync.ts) : le serveur relie le compte du service au profil (code « appareil » à saisir sur
 * son site, QR code pour le téléphone), garde les jetons et synchronise l'historique et la liste.
 */
@Composable
internal fun SyncCard(profileId: String?) {
    if (profileId == null) return
    val connections = LocalAppGraph.current.connections
    var states by remember { mutableStateOf<List<SyncState>>(emptyList()) }
    var reload by remember { mutableIntStateOf(0) }
    LaunchedEffect(profileId, reload) { states = runCatching { connections.syncStates(profileId) }.getOrDefault(emptyList()) }
    val shown = states.filter { it.available }
    if (shown.isEmpty()) return
    SettingsCard(
        tx("Suivi Trakt et Simkl", "Trakt and Simkl tracking"),
        tx("Relie ton compte pour retrouver ton historique et ta liste ici, et y envoyer ce que tu regardes.", "Link your account to bring your history and list here, and send what you watch there."),
    ) {
        shown.forEachIndexed { i, st -> SyncRow(profileId, st, first = i == 0) { reload++ } }
    }
}

@Composable
private fun SyncRow(profileId: String, st: SyncState, first: Boolean, onChange: () -> Unit) {
    val connections = LocalAppGraph.current.connections
    val scope = rememberCoroutineScope()
    var code by remember { mutableStateOf<SyncDeviceCode?>(null) }
    var msg by remember { mutableStateOf<Pair<String, Boolean>?>(null) }
    val name = serviceName(st.service)
    SettingRow(name, syncLine(st), first = first) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            if (st.connected) {
                SettingAction(tx("Synchroniser", "Sync now"), {
                    scope.launch {
                        val r = connections.runSync(profileId, st.service)
                        msg = if (r.isSuccess) tx("Synchronisé.", "Synced.") to false else errorText(r.exceptionOrNull()) to true
                        onChange()
                    }
                })
                SettingAction(tx("Délier", "Unlink"), { scope.launch { connections.unlinkSync(profileId, st.service); onChange() } })
            } else if (code == null) {
                SettingAction(tx("Relier", "Link"), {
                    scope.launch {
                        val r = connections.startSync(profileId, st.service)
                        code = r.getOrNull()
                        r.exceptionOrNull()?.let { msg = errorText(it) to true }
                    }
                }, kind = LsButtonKind.Primary)
            }
        }
    }
    code?.let { c ->
        DeviceCodeBox(c)
        LaunchedEffect(c) {
            val ok = connections.awaitSync(profileId, c).getOrDefault(false)
            code = null
            msg = if (ok) tx("$name est relié.", "$name is linked.") to false else tx("Le code a expiré. Réessaie.", "The code expired. Try again.") to true
            onChange()
        }
    }
    msg?.let { SettingMessage(it.first, it.second) }
}

/** Code à saisir et QR code de la page du service. */
@Composable
private fun DeviceCodeBox(c: SyncDeviceCode) {
    Row(Modifier.padding(vertical = 12.dp), horizontalArrangement = Arrangement.spacedBy(20.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(132.dp).clip(RoundedCornerShape(12.dp)).background(Ls.colors.textHi).padding(8.dp)) {
            QrImage(c.qrUrl, tx("QR code de ${serviceName(c.service)}", "${serviceName(c.service)} QR code"), Modifier.fillMaxWidth().aspectRatio(1f))
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            SettingHint(tx("Scanne le QR code ou ouvre ${c.verificationUrl} et saisis :", "Scan the QR code or open ${c.verificationUrl} and type:"))
            LsText(c.userCode, style = Ls.type.body15.copy(fontSize = 28.sp, fontWeight = FontWeight.Bold, letterSpacing = 0.12.em), color = Ls.colors.textHi, maxLines = 1)
            SettingHint(tx("En attente de validation…", "Waiting for approval…"))
        }
    }
}

internal fun serviceName(s: SyncService): String = when (s) {
    SyncService.Trakt -> "Trakt"
    SyncService.Simkl -> "Simkl"
}

internal fun syncLine(st: SyncState): String = when {
    !st.connected -> tx("Non relié", "Not linked")
    st.lastError != null -> tx("Relié à ${st.username ?: "—"} · dernière synchro en échec", "Linked to ${st.username ?: "—"} · last sync failed")
    st.lastSyncAt != null -> tx("Relié à ${st.username ?: "—"} · synchro ${st.lastSyncAt!!.take(10)}", "Linked to ${st.username ?: "—"} · synced ${st.lastSyncAt!!.take(10)}")
    else -> tx("Relié à ${st.username ?: "—"}", "Linked to ${st.username ?: "—"}")
}

/**
 * Foyer (household.ts) : le profil principal crée un lien d'invitation pour un profil adulte, valable 72 h ; le membre
 * invité l'ouvre pour prendre ce profil avec son propre identifiant. Liens en cours, révocables.
 */
@Composable
internal fun HouseholdCard(profiles: List<Profile>) {
    val connections = LocalAppGraph.current.connections
    val scope = rememberCoroutineScope()
    var invites by remember { mutableStateOf<List<HouseholdInvite>>(emptyList()) }
    var link by remember { mutableStateOf<HouseholdLink?>(null) }
    var reload by remember { mutableIntStateOf(0) }
    var error by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(reload) { invites = runCatching { connections.householdInvites() }.getOrDefault(emptyList()) }
    val members = profiles.filter { !it.isMain && !it.kid }
    SettingsCard(
        tx("Foyer", "Household"),
        tx("Invite un proche sur un de tes profils : il s’y connecte avec son propre identifiant. Le lien vaut 72 heures.", "Invite someone close to one of your profiles: they sign in with their own username. The link lasts 72 hours."),
    ) {
        if (members.isEmpty()) SettingHint(tx("Crée d’abord un profil adulte à partager.", "First create an adult profile to share."))
        members.forEachIndexed { i, p ->
            SettingRow(p.name, first = i == 0) {
                SettingAction(tx("Créer un lien", "Create a link"), {
                    scope.launch {
                        val r = connections.createHouseholdInvite(p.id)
                        link = r.getOrNull()
                        error = r.exceptionOrNull()?.let(::errorText)
                        reload++
                    }
                })
            }
        }
        link?.let { SettingRow(tx("Lien à envoyer", "Link to send"), it.url, stack = true) { SettingHint(tx("Expire le ${it.expiresAt.take(10)}", "Expires on ${it.expiresAt.take(10)}")) } }
        SettingMessage(error, error = true)
        invites.filter { it.state == "pending" }.forEach { inv ->
            SettingRow(inv.profileName, tx("Invitation en attente · expire le ${inv.expiresAt.take(10)}", "Pending invite · expires on ${inv.expiresAt.take(10)}")) {
                SettingAction(tx("Révoquer", "Revoke"), { scope.launch { connections.revokeHouseholdInvite(inv.id); reload++ } })
            }
        }
    }
}
