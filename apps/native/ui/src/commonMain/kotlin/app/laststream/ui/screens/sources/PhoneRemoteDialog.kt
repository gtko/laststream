package app.laststream.ui.screens.sources

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.SourcesText
import app.laststream.core.model.PairedPhone
import app.laststream.core.model.PhoneRemoteState
import app.laststream.core.model.PhoneRemoteStatus
import app.laststream.core.repo.PhoneRemote
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsDialog
import app.laststream.ui.design.LsText
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.screens.auth.QrImage

private fun rmText(en: Boolean, fr: String, enText: String): String = if (en) enText else fr

/**
 * « Piloter avec mon téléphone » (ui/remoteDialog.ts) : QR code à scanner, téléphones appairés et déconnexion. Un code
 * valable reste affiché tant que la fenêtre est ouverte ; le téléphone n'a besoin ni de l'app ni d'un compte.
 */
@Composable
fun PhoneRemoteDialog(open: Boolean, onDismiss: () -> Unit, remote: PhoneRemote = LocalAppGraph.current.phoneRemote) {
    val en = SourcesText.current.en
    val state by remote.state.collectAsState()
    if (open) DisposableEffect(remote) {
        remote.showCode(true)
        onDispose { remote.showCode(false) }
    }
    LsDialog(open, onDismiss, title = rmText(en, "Piloter avec mon téléphone", "Control with my phone"), maxWidth = 560.dp) {
        Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
            RemotePairingBlock(en, state)
            if (state.phones.isNotEmpty()) {
                PairedPhonesList(
                    en = en,
                    phones = state.phones,
                    onRevoke = remote::revoke,
                    onRevokeAll = { remote.revoke(null) },
                    onForget = { remote.forget(); onDismiss() },
                )
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                LsButton(rmText(en, "Fermer", "Close"), onDismiss, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
            }
        }
    }
}

/** Ce qui est dit à la place du QR code tant qu'il n'est pas prêt. */
internal fun remoteStatusText(status: PhoneRemoteStatus, en: Boolean): String = when (status) {
    PhoneRemoteStatus.Unavailable -> rmText(en, "La télécommande n’est pas disponible sur ce serveur.", "Phone remote is unavailable on this server.")
    PhoneRemoteStatus.Failed -> rmText(en, "Impossible de préparer le code. Vérifie la connexion puis rouvre cette fenêtre.", "Could not prepare the code. Check your connection, then reopen this window.")
    PhoneRemoteStatus.Idle, PhoneRemoteStatus.Connecting, PhoneRemoteStatus.Ready -> rmText(en, "Préparation du code…", "Preparing code…")
}

@Composable
private fun RemotePairingBlock(en: Boolean, state: PhoneRemoteState) {
    val colors = Ls.colors
    val shape = RoundedCornerShape(12.dp)
    val url = state.qrUrl
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(180.dp).clip(shape).border(1.dp, colors.line2, shape), contentAlignment = Alignment.Center) {
            if (url != null) QrImage(url, rmText(en, "QR code de la télécommande", "Phone remote QR code"), Modifier.size(180.dp))
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            LsText(
                rmText(
                    en,
                    "Scanne ce code avec l’appareil photo de ton téléphone : il devient la télécommande de cet écran (flèches, recherche au clavier, lecture, langues et volume).",
                    "Scan this code with your phone camera: it becomes the remote for this screen (arrows, keyboard search, playback, languages and volume).",
                ),
                style = Ls.type.bodySmall.copy(fontSize = 13.5.sp),
                color = colors.soft,
            )
            LsText(
                if (url != null) rmText(en, "Le code change toutes les 5 minutes et ne sert qu’une fois. Aucun compte n’est demandé sur le téléphone.", "The code changes every 5 minutes and works once. No account is needed on the phone.")
                else remoteStatusText(state.status, en),
                style = Ls.type.meta.copy(fontSize = 12.sp),
                color = colors.dim,
            )
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PairedPhonesList(en: Boolean, phones: List<PairedPhone>, onRevoke: (String) -> Unit, onRevokeAll: () -> Unit, onForget: () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        LsText(rmText(en, "Téléphones appairés", "Paired phones"), style = Ls.type.cardTitle.copy(fontSize = 15.sp, fontWeight = FontWeight.Bold), color = Ls.colors.soft)
        for (phone in phones) PairedPhoneRow(en, phone) { onRevoke(phone.id) }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            LsButton(rmText(en, "Déconnecter tous les téléphones", "Disconnect all phones"), onRevokeAll, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
            LsButton(rmText(en, "Ne plus utiliser la télécommande sur cet écran", "Stop using remote on this screen"), onForget, kind = LsButtonKind.Outline, size = LsButtonSize.Small)
        }
    }
}

@Composable
private fun PairedPhoneRow(en: Boolean, phone: PairedPhone, onRevoke: () -> Unit) {
    val colors = Ls.colors
    val shape = RoundedCornerShape(10.dp)
    val stateLabel = if (phone.online) rmText(en, "connecté", "connected") else rmText(en, "hors ligne", "offline")
    Row(
        Modifier.fillMaxWidth().clip(shape).background(colors.surface2).border(1.dp, colors.line2, shape).padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(Modifier.size(8.dp).clip(CircleShape).background(if (phone.online) colors.accent else colors.dim))
        Column(Modifier.weight(1f)) {
            LsText(phone.name, style = Ls.type.body15.copy(fontWeight = FontWeight.SemiBold))
            LsText(stateLabel, style = Ls.type.meta.copy(fontSize = 12.sp), color = colors.dim)
        }
        LsButton(rmText(en, "Déconnecter", "Disconnect"), onRevoke, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
    }
}
