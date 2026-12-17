package app.laststream.ui.screens.player

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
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
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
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
import app.laststream.ui.design.LsPlayerIcons
import app.laststream.ui.design.LsText
import app.laststream.ui.screens.detail.EndTime
import app.laststream.ui.screens.detail.tx
import kotlin.math.roundToInt
import kotlinx.coroutines.delay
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
                window = window, lengthSec = lengthSec, busy = busy, error = error,
                canClip = ctx.extras.capabilities.clips,
                cb = ClipPickerCallbacks(
                    onDuration = { d ->
                        lengthSec = d
                        window = ClipShareLogic.rangeEndingAt(window.endSec, ctx.state.value.durationSec, d)
                    },
                    onShift = { by -> window = ClipShareLogic.shift(window, by, ctx.state.value.durationSec) },
                    onPreview = { previewClipWindow(ctx, window) },
                    onSave = {
                        busy = true; error = null
                        saveClipWindow(ctx, window) { path, err ->
                            busy = false; if (path != null) saved = SavedClip(path, window) else error = err
                        }
                    },
                    onShareMoment = { ctx.open(PlayerPanel.Social) },
                ),
            )
        }
    }
}

private fun previewClipWindow(ctx: PanelContext, window: ClipWindow) {
    ctx.session.engine.seek(window.startSec)
    ctx.session.engine.setPaused(false)
    val endAt = window.endSec
    ctx.session.scope.launch {
        delay((window.lengthSec * 1000).toLong().coerceIn(500L, 16_000L))
        if (ctx.state.value.positionSec >= endAt - 0.5) ctx.session.engine.setPaused(true)
    }
}

private fun saveClipWindow(ctx: PanelContext, window: ClipWindow, onResult: (String?, String?) -> Unit) {
    ctx.extras.clipRange(window.startSec, window.endSec) { res ->
        res.onSuccess { path ->
            ctx.toast(PlayerTexts.current.clipSaved.replace("{path}", path))
            onResult(path, null)
        }.onFailure { err ->
            val msg = err.message?.takeIf { it.isNotBlank() && it != "clip" } ?: PlayerTexts.current.clipFailed
            ctx.toast(msg)
            onResult(null, msg)
        }
    }
}

private data class ClipPickerCallbacks(
    val onDuration: (Double) -> Unit,
    val onShift: (Double) -> Unit,
    val onPreview: () -> Unit,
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
    ClipTimelineStrip(window)
    PanelHeading(tx("Durée de l’extrait", "Clip length"))
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        ClipShareLogic.DURATIONS.forEach { d ->
            LsChip("${d.roundToInt()} s", kotlin.math.abs(lengthSec - d) < 0.1, { cb.onDuration(d) })
        }
    }
    PanelHeading(tx("Ajuster la plage", "Adjust range"))
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        LsChip("−5 s", false, { cb.onShift(-5.0) })
        LsChip("+5 s", false, { cb.onShift(5.0) })
        LsButton(tx("Aperçu", "Preview"), cb.onPreview, kind = LsButtonKind.Ghost, size = LsButtonSize.Small, icon = LsPlayerIcons.Play)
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

/** Frise visuelle de 60 s autour de la plage choisie (`lp-clip-strip`). */
@Composable
private fun ClipTimelineStrip(window: ClipWindow) {
    val colors = Ls.colors
    val winStart = (window.startSec - 15.0).coerceAtLeast(0.0)
    val winEnd = (winStart + 60.0).coerceAtLeast(window.endSec + 5.0)
    val span = (winEnd - winStart).coerceAtLeast(1.0)
    val startFrac = ((window.startSec - winStart) / span).toFloat().coerceIn(0f, 1f)
    val endFrac = ((window.endSec - winStart) / span).toFloat().coerceIn(startFrac, 1f)
    val accent = colors.accent
    val tickColor = colors.onMedia.copy(alpha = 0.22f)
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Box(
            Modifier
                .fillMaxWidth()
                .height(34.dp)
                .clip(RoundedCornerShape(8.dp))
                .background(colors.bg.copy(alpha = 0.72f))
                .border(1.dp, colors.line2, RoundedCornerShape(8.dp))
                .drawBehind {
                    for (i in 1 until 12) {
                        val x = size.width * (i / 12f)
                        val tall = i % 3 == 0
                        val th = if (tall) size.height * 0.48f else size.height * 0.26f
                        drawLine(tickColor, Offset(x, size.height - th), Offset(x, size.height), 1.dp.toPx())
                    }
                    val left = size.width * startFrac
                    val w = (size.width * (endFrac - startFrac)).coerceAtLeast(8.dp.toPx())
                    drawRoundRect(accent.copy(alpha = 0.34f), Offset(left, 3.dp.toPx()), Size(w, size.height - 6.dp.toPx()), CornerRadius(6.dp.toPx()))
                    drawRect(accent, Offset(left, 2.dp.toPx()), Size(3.dp.toPx(), size.height - 4.dp.toPx()))
                    drawRect(accent, Offset((left + w - 3.dp.toPx()).coerceAtLeast(left), 2.dp.toPx()), Size(3.dp.toPx(), size.height - 4.dp.toPx()))
                },
        )
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            LsText(EndTime.clock(winStart), style = Ls.type.contLeft, color = colors.dim)
            LsText(EndTime.clock(winEnd), style = Ls.type.contLeft, color = colors.dim)
        }
    }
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
            LsButton(tx("Ouvrir le dossier", "Open folder"), {
                val opened = openClipFolder(done.path)
                if (!opened) ctx.toast(tx("Impossible d’ouvrir le dossier.", "Could not open folder."))
            }, size = LsButtonSize.Small)
            LsButton(tx("Copier le chemin", "Copy path"), {
                clipboard.setText(AnnotatedString(done.path))
                ctx.toast(tx("Chemin copié", "Path copied"))
            }, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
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
