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
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.SourcesText
import app.laststream.core.repo.Settings
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsDialog
import app.laststream.ui.design.LsText
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.screens.auth.QrImage

private fun rmText(en: Boolean, fr: String, enText: String): String = if (en) enText else fr

/** État du canal d'appairage télécommande téléphone (réf. apps/web/src/ui/remoteDialog.ts). */
enum class RemotePairingStatus { Idle, Connecting, Ready, Unavailable, Error }

/** Téléphone appairé pouvant piloter cet écran bureau/TV. */
data class PairedPhone(
    val id: String,
    val name: String,
    val online: Boolean = true,
)

/** Logique pure d'appairage télécommande téléphone : code court, URL QR, compte à rebours et persistance. */
object PhoneRemoteLogic {
    const val CODE_TTL_SEC = 300
    const val PHONES_KEY = "laststream.phoneRemote.phones.v1"
    const val ENABLED_KEY = "laststream.phoneRemote.enabled"
    private const val ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

    /** Génère un code court déterministe `XXX-XXX` à partir d'une graine (ex. horodatage ou compteur). */
    fun generateShortCode(seed: Long): String {
        var x = seed xor 0x5DEECE66DL
        val chars = CharArray(6)
        for (i in chars.indices) {
            x = (x * 6364136223846793005L + 1442695040888963407L)
            val idx = ((x ushr 16) and 0x7FFFFFFFL).toInt() % ALPHABET.length
            chars[i] = ALPHABET[idx]
        }
        return "${chars[0]}${chars[1]}${chars[2]}-${chars[3]}${chars[4]}${chars[5]}"
    }

    /** URL encodée dans le QR code scanné par le téléphone. */
    fun pairingUrl(shortCode: String, baseUrl: String = "https://app.laststream.tv"): String {
        val clean = shortCode.replace("-", "").trim().uppercase()
        return "${baseUrl.trimEnd('/')}/remote?code=$clean"
    }

    /** Formate le temps restant avant renouvellement du code (`5:00`). */
    fun formatCountdown(seconds: Int): String {
        val clamped = seconds.coerceAtLeast(0)
        return "${clamped / 60}:${(clamped % 60).toString().padStart(2, '0')}"
    }

    /** Message d'état affiché lorsque le QR n'est pas prêt. */
    fun statusMessage(status: RemotePairingStatus, en: Boolean = false): String = when (status) {
        RemotePairingStatus.Ready -> ""
        RemotePairingStatus.Connecting, RemotePairingStatus.Idle -> rmText(en, "Préparation du code…", "Preparing code…")
        RemotePairingStatus.Unavailable -> rmText(en, "La télécommande n’est pas disponible sur ce serveur.", "Phone remote is unavailable on this server.")
        RemotePairingStatus.Error -> rmText(en, "Impossible de préparer le code. Vérifie la connexion.", "Could not prepare pairing code. Check your connection.")
    }

    fun loadPhones(settings: Settings): List<PairedPhone> {
        val raw = settings.get(PHONES_KEY).orEmpty()
        if (raw.isBlank()) return emptyList()
        return raw.split('\n').mapNotNull { line ->
            val p = line.split('\t')
            if (p.size < 3) null else PairedPhone(p[0], p[1], p[2] == "1")
        }
    }

    fun savePhones(settings: Settings, phones: List<PairedPhone>) {
        val encoded = phones.joinToString("\n") { p ->
            val id = p.id.replace('\t', ' ').replace('\n', ' ')
            val name = p.name.replace('\t', ' ').replace('\n', ' ')
            "$id\t$name\t${if (p.online) "1" else "0"}"
        }
        settings.set(PHONES_KEY, encoded)
    }

    fun isEnabled(settings: Settings): Boolean = settings.get(ENABLED_KEY) != "0"

    fun setEnabled(settings: Settings, enabled: Boolean) {
        settings.set(ENABLED_KEY, if (enabled) "1" else "0")
    }

    fun revoke(phones: List<PairedPhone>, id: String): List<PairedPhone> = phones.filterNot { it.id == id }
}

/**
 * Dialogue « Piloter avec mon téléphone » (réf. apps/web/src/ui/remoteDialog.ts, remote/phone.ts) :
 * QR code (via [QrImage]), code court, liste des téléphones connectés/hors ligne et révocation.
 */
@Composable
fun PhoneRemoteDialog(
    open: Boolean,
    onDismiss: () -> Unit,
    settings: Settings = LocalAppGraph.current.settings,
    initialStatus: RemotePairingStatus = RemotePairingStatus.Ready,
    initialSeed: Long = 1_700_000_000L,
) {
    val en = SourcesText.current.en
    var enabled by remember(open, settings) { mutableStateOf(PhoneRemoteLogic.isEnabled(settings)) }
    var phones by remember(open, settings) { mutableStateOf(PhoneRemoteLogic.loadPhones(settings)) }
    var generation by remember(open) { mutableIntStateOf(0) }
    val status = if (enabled) initialStatus else RemotePairingStatus.Unavailable
    val shortCode = remember(initialSeed, generation) { PhoneRemoteLogic.generateShortCode(initialSeed + generation * 7919L) }
    val qrUrl = remember(shortCode) { PhoneRemoteLogic.pairingUrl(shortCode) }

    fun updatePhones(next: List<PairedPhone>) {
        phones = next
        PhoneRemoteLogic.savePhones(settings, next)
    }

    LsDialog(open, onDismiss, title = rmText(en, "Piloter avec mon téléphone", "Control with my phone"), maxWidth = 560.dp) {
        Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
            if (!enabled) {
                RemoteDisabledNotice(en) { enabled = true; PhoneRemoteLogic.setEnabled(settings, true) }
            } else {
                RemotePairingBlock(en, status, shortCode, qrUrl) { generation++ }
            }
            if (phones.isNotEmpty()) {
                PairedPhonesList(
                    en = en,
                    phones = phones,
                    onRevoke = { id -> updatePhones(PhoneRemoteLogic.revoke(phones, id)) },
                    onRevokeAll = { updatePhones(emptyList()) },
                    onDisable = { updatePhones(emptyList()); enabled = false; PhoneRemoteLogic.setEnabled(settings, false) },
                )
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                LsButton(rmText(en, "Fermer", "Close"), onDismiss, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
            }
        }
    }
}

@Composable
private fun RemoteDisabledNotice(en: Boolean, onEnable: () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        LsText(rmText(en, "La télécommande téléphone est désactivée sur cet écran.", "Phone remote is disabled on this screen."), style = Ls.type.bodySmall, color = Ls.colors.muted)
        LsButton(rmText(en, "Réactiver la télécommande", "Enable phone remote"), onEnable, size = LsButtonSize.Small)
    }
}

@Composable
private fun RemotePairingBlock(en: Boolean, status: RemotePairingStatus, shortCode: String, qrUrl: String, onRefresh: () -> Unit) {
    val colors = Ls.colors
    val shape = RoundedCornerShape(12.dp)
    val ttl = PhoneRemoteLogic.formatCountdown(PhoneRemoteLogic.CODE_TTL_SEC)
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
        if (status == RemotePairingStatus.Ready) {
            QrImage(qrUrl, rmText(en, "QR code de la télécommande", "Phone remote QR code"), Modifier.size(160.dp).clip(shape).border(1.dp, colors.line2, shape))
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            LsText(
                rmText(en, "Scanne ce code avec l’appareil photo de ton téléphone : il devient la télécommande de cet écran.", "Scan this code with your phone camera to control playback, navigation, languages and volume."),
                style = Ls.type.bodySmall.copy(fontSize = 13.5.sp),
                color = colors.soft,
            )
            if (status == RemotePairingStatus.Ready) {
                LsText(shortCode, style = Ls.type.pageTitle.copy(fontSize = 26.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 4.sp), color = colors.text)
                LsText(rmText(en, "Valable $ttl · usage unique, sans compte.", "Valid for $ttl · single use, no login required."), style = Ls.type.meta.copy(fontSize = 12.sp), color = colors.dim)
                LsButton(rmText(en, "Nouveau code", "New code"), onRefresh, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
            } else {
                LsText(PhoneRemoteLogic.statusMessage(status, en), style = Ls.type.meta, color = colors.muted)
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PairedPhonesList(en: Boolean, phones: List<PairedPhone>, onRevoke: (String) -> Unit, onRevokeAll: () -> Unit, onDisable: () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        LsText(rmText(en, "Téléphones appairés", "Paired phones"), style = Ls.type.cardTitle.copy(fontSize = 15.sp, fontWeight = FontWeight.Bold), color = Ls.colors.soft)
        for (phone in phones) PairedPhoneRow(en, phone) { onRevoke(phone.id) }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            LsButton(rmText(en, "Déconnecter tous les téléphones", "Disconnect all phones"), onRevokeAll, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
            LsButton(rmText(en, "Ne plus utiliser la télécommande sur cet écran", "Stop using remote on this screen"), onDisable, kind = LsButtonKind.Outline, size = LsButtonSize.Small)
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
