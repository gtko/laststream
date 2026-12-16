package app.laststream.ui.screens.player

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.PlayerTexts
import app.laststream.core.model.Friend
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsChip
import app.laststream.ui.design.LsText
import app.laststream.ui.screens.detail.EndTime
import app.laststream.ui.screens.detail.tx
import kotlin.math.roundToInt
import kotlinx.coroutines.launch

/** Plage choisie pour un extrait vidéo (en secondes). */
data class ClipWindow(val startSec: Double, val endSec: Double) {
    val lengthSec: Double get() = (endSec - startSec).coerceAtLeast(0.0)
    val valid: Boolean get() = lengthSec >= ClipShareLogic.MIN_SEC
}

/** Logique pure du panneau d'extrait vidéo / clip (apps/web/src/player/clipView.ts). */
object ClipShareLogic {
    const val MIN_SEC = 2.0
    const val MAX_SEC = 15.0
    val DURATIONS = listOf(5.0, 10.0, 15.0)

    /** Plage se terminant à [posSec], de durée [lengthSec] (bornée entre 2 s et 15 s) dans `[0, durationSec]`. */
    fun rangeEndingAt(posSec: Double, durationSec: Double, lengthSec: Double = MAX_SEC): ClipWindow {
        val len = lengthSec.coerceIn(MIN_SEC, MAX_SEC)
        val end = if (durationSec > 0) posSec.coerceIn(0.0, durationSec) else posSec.coerceAtLeast(0.0)
        val start = (end - len).coerceAtLeast(0.0)
        return ClipWindow(start, end)
    }

    /** Décale la plage de [bySec] secondes en conservant sa durée, bornée dans `[0, durationSec]`. */
    fun shift(window: ClipWindow, bySec: Double, durationSec: Double): ClipWindow {
        val len = window.lengthSec
        val maxStart = if (durationSec > 0) (durationSec - len).coerceAtLeast(0.0) else Double.MAX_VALUE
        val start = (window.startSec + bySec).coerceIn(0.0, maxStart)
        val end = if (durationSec > 0) (start + len).coerceAtMost(durationSec) else start + len
        return ClipWindow(start, end)
    }

    /** Libellé lisible : « De 01:25 à 01:40 · 15 s ». */
    fun rangeLabel(window: ClipWindow, french: Boolean = true): String {
        val s = EndTime.clock(window.startSec)
        val e = EndTime.clock(window.endSec)
        val len = window.lengthSec.roundToInt()
        return if (french) "De $s à $e · $len s" else "From $s to $e · $len s"
    }
}

private data class SavedClip(val path: String, val window: ClipWindow)

/** Panneau « Partager un extrait » : choix de la plage (5/10/15 s), création, retour clair et partage à un ami. */
@Composable
internal fun ClipPanel(ctx: PanelContext) {
    val st = ctx.state.value
    val french = tx("fr", "en") == "fr"
    val snapshot by ctx.session.graph.social.friends.collectAsState()
    val friends = remember(snapshot) { PlayerSocialLogic.orderedFriends(snapshot) }
    var lengthSec by remember { mutableStateOf(ClipShareLogic.MAX_SEC) }
    var window by remember { mutableStateOf(ClipShareLogic.rangeEndingAt(st.positionSec, st.durationSec, lengthSec)) }
    var busy by remember { mutableStateOf(false) }
    var saved by remember { mutableStateOf<SavedClip?>(null) }
    var error by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(Unit) { runCatching { ctx.session.graph.social.refresh() } }

    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        val done = saved
        if (done != null) {
            ClipReadyCard(done, french, friends, ctx) { saved = null; error = null }
        } else {
            ClipPickerBody(
                window = window,
                lengthSec = lengthSec,
                busy = busy,
                error = error,
                canClip = ctx.extras.capabilities.clips,
                cb = ClipPickerCallbacks(
                    onDuration = { d ->
                        lengthSec = d
                        window = ClipShareLogic.rangeEndingAt(window.endSec, ctx.state.value.durationSec, d)
                    },
                    onShift = { by -> window = ClipShareLogic.shift(window, by, ctx.state.value.durationSec) },
                    onSave = {
                        busy = true
                        error = null
                        ctx.extras.clipRange(window.startSec, window.endSec) { res ->
                            busy = false
                            res.onSuccess { path ->
                                saved = SavedClip(path, window)
                                ctx.toast(PlayerTexts.current.clipSaved.replace("{path}", path))
                            }.onFailure {
                                error = PlayerTexts.current.clipFailed
                                ctx.toast(PlayerTexts.current.clipFailed)
                            }
                        }
                    },
                    onShareMoment = { ctx.open(PlayerPanel.Social) },
                ),
            )
        }
    }
}

private data class ClipPickerCallbacks(
    val onDuration: (Double) -> Unit,
    val onShift: (Double) -> Unit,
    val onSave: () -> Unit,
    val onShareMoment: () -> Unit,
)

@Composable
private fun ClipPickerBody(
    window: ClipWindow,
    lengthSec: Double,
    busy: Boolean,
    error: String?,
    canClip: Boolean,
    cb: ClipPickerCallbacks,
) {
    val french = tx("fr", "en") == "fr"
    LsText(ClipShareLogic.rangeLabel(window, french), style = Ls.type.rowTitle, color = Ls.colors.text)
    PanelHeading(tx("Durée de l’extrait", "Clip length"))
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        ClipShareLogic.DURATIONS.forEach { d ->
            LsChip("${d.roundToInt()} s", kotlin.math.abs(lengthSec - d) < 0.1, { cb.onDuration(d) })
        }
    }
    PanelHeading(tx("Décaler la plage", "Shift range"))
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        LsChip("−5 s", false, { cb.onShift(-5.0) })
        LsChip("+5 s", false, { cb.onShift(5.0) })
    }
    if (error != null) LsText(error, style = Ls.type.body15, color = Ls.colors.accent)
    if (canClip) {
        LsButton(
            if (busy) tx("Création en cours…", "Creating clip…") else tx("Créer l’extrait", "Create clip"),
            cb.onSave,
            enabled = !busy && window.valid,
        )
    } else {
        LsText(tx("L’enregistrement d’extrait n’est pas disponible sur ce lecteur.", "Clip recording is not available on this player."), style = Ls.type.body15, color = Ls.colors.dim)
    }
    LsButton(tx("Envoyer ce moment à un ami", "Send this moment to a friend"), cb.onShareMoment, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
}

@Composable
private fun ClipReadyCard(done: SavedClip, french: Boolean, friends: List<Friend>, ctx: PanelContext, onReset: () -> Unit) {
    val colors = Ls.colors
    val clipboard = LocalClipboardManager.current
    Column(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(colors.ink.copy(alpha = 0.08f))
            .border(1.dp, colors.line2, RoundedCornerShape(14.dp))
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        LsText(tx("Ton extrait est prêt", "Your clip is ready"), style = Ls.type.rowTitle, color = colors.text)
        LsText(ClipShareLogic.rangeLabel(done.window, french), style = Ls.type.body15.copy(fontWeight = FontWeight.SemiBold), color = colors.accent)
        LsText(done.path, style = Ls.type.cardMeta, color = colors.dim, maxLines = 3)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            LsButton(tx("Copier le chemin", "Copy path"), {
                clipboard.setText(AnnotatedString(done.path))
                ctx.toast(tx("Chemin copié", "Path copied"))
            }, size = LsButtonSize.Small)
            LsButton(tx("Refaire un extrait", "Make another clip"), onReset, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
        }
    }
    if (friends.isNotEmpty()) {
        PanelHeading(tx("Partager à un ami", "Share with a friend"))
        friends.take(6).forEach { f ->
            PanelOption(f.displayName, tx("Envoyer l’extrait", "Send clip"), false, {
                val msg = PlayerSocialLogic.shareMessage(ctx.session.request, done.window.startSec, done.path, french)
                ctx.session.scope.launch {
                    ctx.session.graph.social.messages.sendMessage("dm:${f.pid}", msg)
                        .onSuccess { ctx.toast(tx("Extrait envoyé à ${f.displayName}", "Clip sent to ${f.displayName}")) }
                        .onFailure { ctx.toast(tx("Envoi impossible.", "Could not send clip.")) }
                }
            })
        }
    } else {
        LsButton(tx("Ouvrir Social", "Open Social"), { ctx.open(PlayerPanel.Social) }, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
    }
}
