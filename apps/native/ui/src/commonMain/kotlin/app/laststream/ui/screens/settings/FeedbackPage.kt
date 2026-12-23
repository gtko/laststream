package app.laststream.ui.screens.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.Strings
import app.laststream.core.model.FeedbackKind
import app.laststream.core.model.FeedbackReport
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsDevice
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.screens.auth.errorText
import app.laststream.ui.screens.detail.tx
import kotlinx.coroutines.launch

/** Message demandé : le motif seul suffit. Null : l'envoi peut partir. */
internal fun feedbackMissing(kind: FeedbackKind, message: String, reason: String): String? = when {
    message.isNotBlank() || reason.isNotBlank() -> null
    kind == FeedbackKind.Idea -> tx("Décris ton idée en quelques mots.", "Describe your idea in a few words.")
    else -> tx("Dis-nous en quelques mots ce qui ne va pas.", "Tell us in a few words what happened.")
}

/** Feedback (`feedbackSend.ts`) : un sujet du forum communautaire, au nom du profil. « Envoyé » seulement si le serveur l'a pris. */
@Composable
internal fun FeedbackPage(onClose: () -> Unit) {
    val forum = LocalAppGraph.current.forum
    val scope = rememberCoroutineScope()
    val version = LocalAppVersion.current
    val device = Ls.metrics.device
    var kind by remember { mutableStateOf(FeedbackKind.Bug) }
    var reason by remember { mutableStateOf("") }
    var includeTech by remember { mutableStateOf(true) }
    val message = rememberTextFieldState()
    var error by remember { mutableStateOf<String?>(null) }
    var sent by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    val send: () -> Unit = {
        val text = message.text.toString()
        error = feedbackMissing(kind, text, reason)
        if (error == null) {
            busy = true
            scope.launch {
                val report = FeedbackReport.of(kind, reason, text, version.takeIf { includeTech }, platformName(device).takeIf { includeTech })
                forum.feedback(report).onSuccess { sent = true }.onFailure { error = errorText(it) }
                busy = false
            }
        }
    }

    OverlayPage(tx("Envoyer un feedback", "Send feedback"), onClose) {
        if (sent) {
            SettingsCard(tx("Merci, c’est envoyé.", "Thanks, it’s sent.")) {
                SettingHint(tx("Ton retour est sur le forum : l’équipe y répond.", "Your feedback is on the forum, where the team answers."))
            }
            LsButton(tx("Fermer", "Close"), onClose)
            return@OverlayPage
        }
        SettingSegmented(listOf(FeedbackKind.Bug to "Bug", FeedbackKind.Idea to tx("Idée", "Idea")), kind) { kind = it; error = null }
        SettingChips(feedbackReasons().map { it to it }, selected = { it == reason }) { picked -> reason = if (reason == picked) "" else picked }
        SettingTextField(tx("Ton message", "Your message"), message, placeholder = tx("Décris ton retour…", "Describe your feedback…"), invalid = error != null)
        SettingHint(tx("Publié sur le forum sous le nom de ton profil. Les liens et les e-mails sont retirés.", "Posted on the forum under your profile name. Links and emails are removed."))
        SettingsCard(null) {
            SettingRow(tx("Joindre la version et le type d’appareil", "Attach the version and device type"), first = true) {
                SettingSwitch(includeTech, tx("Joindre la version et le type d’appareil", "Attach the version and device type")) { includeTech = it }
            }
        }
        SettingMessage(error, error = true)
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            LsButton(Strings.current.cancel, onClose, kind = LsButtonKind.Ghost)
            LsButton(tx("Envoyer", "Send"), send, enabled = !busy)
        }
    }
}

private fun feedbackReasons() = listOf(
    tx("Lecture", "Playback"), tx("Sous-titres", "Subtitles"), tx("Interface", "Interface"), tx("Synchro", "Sync"), tx("Télécommande", "Remote"),
)

/** Type d'appareil compris par le forum. */
private fun platformName(device: LsDevice): String = when (device) {
    LsDevice.Tv -> "tv"
    LsDevice.Phone -> "android"
    LsDevice.Desktop -> "windows"
}
