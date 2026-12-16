package app.laststream.ui.screens.sources

import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.SourcesText
import app.laststream.core.model.AddonStatus
import app.laststream.core.model.SourceEntry
import app.laststream.ui.design.Dpad
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsIcon
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsRings
import app.laststream.ui.design.LsText
import app.laststream.ui.design.dpad
import app.laststream.ui.design.isBack
import app.laststream.ui.design.isConfirm
import app.laststream.ui.design.lsClickable
import app.laststream.ui.design.rememberLsInteraction
import app.laststream.ui.design.ring
import app.laststream.ui.screens.settings.SettingSwitch
import kotlinx.coroutines.delay
import kotlin.time.TimeSource

/** Réactions d'une ligne de la liste des sources (souris, tactile, télécommande). */
internal class RowHandlers(
    val toggle: (Boolean) -> Unit,
    val menu: () -> Unit,
    val grab: () -> Unit,
    val move: (Int) -> Unit,
    val drop: () -> Unit,
    val drag: (Float) -> Unit,
    val dragEnd: () -> Unit,
)

/**
 * Ligne de la liste unifiée (`.src-card`) : priorité, poignée, logo, nom et sous-titre, pastille d'état, interrupteur et
 * « … ». TV : la ligne entière prend le focus ; OK bref ouvre les actions, OK maintenu la prend (▲▼ puis OK pour la
 * poser). Souris et tactile : glisser la poignée.
 */
@Composable
internal fun SourceRow(entry: SourceEntry, index: Int, grabbed: Boolean, dragOffset: Float, handlers: RowHandlers) {
    val tv = Ls.metrics.isTv
    val i = rememberLsInteraction()
    val lifted = grabbed || dragOffset != 0f
    Row(
        Modifier.fillMaxWidth()
            .lifted(dragOffset, lifted, entry.enabled)
            .rowFrame(focused = tv && i.state.ringVisible, grabbed = grabbed, lifted = lifted)
            .then(if (tv) Modifier.tvRowKeys(grabbed, handlers).lsClickable(i, handlers.menu, label = entry.name) else Modifier)
            .defaultMinSize(minHeight = 64.dp)
            .padding(start = 8.dp, end = 12.dp, top = 8.dp, bottom = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        RowPosition(index, grabbed)
        if (!tv) DragHandle(handlers)
        SourceLogo(entry)
        RowMeta(entry, Modifier.weight(1f))
        StatusDot(SourcesLogic.status(entry))
        if (!tv) RowControls(entry, handlers)
    }
}

/** Cadre de la ligne : anneau de focus (TV), fond, bordure accentuée quand elle est prise. */
@Composable
private fun Modifier.rowFrame(focused: Boolean, grabbed: Boolean, lifted: Boolean): Modifier {
    val colors = Ls.colors
    val shape = RoundedCornerShape(14.dp)
    return ring(LsRings.card(), 14.dp) { if (focused && !grabbed) 1f else 0f }
        .clip(shape).background(if (focused) colors.surface else colors.bg)
        .border(if (lifted) 2.dp else 1.dp, if (lifted) colors.accent else colors.line2, shape)
}

/** Ligne glissée ou prise : suit le doigt, légèrement agrandie ; ligne désactivée estompée. */
private fun Modifier.lifted(dragOffset: Float, lifted: Boolean, enabled: Boolean): Modifier = graphicsLayer {
    translationY = dragOffset
    alpha = if (enabled || lifted) 1f else 0.6f
    if (lifted) { scaleX = 1.01f; scaleY = 1.01f }
}

/** Souris et tactile : interrupteur et « … ». */
@Composable
private fun RowControls(entry: SourceEntry, handlers: RowHandlers) {
    SettingSwitch(entry.enabled, entry.name) { handlers.toggle(it) }
    MoreButton(handlers.menu)
}

/** Touches de la télécommande : OK maintenu prend la ligne, ▲▼ la déplacent, OK ou Retour la posent. */
private fun Modifier.tvRowKeys(grabbed: Boolean, h: RowHandlers): Modifier = this.then(
    Modifier.onPreviewKeyEvent { e ->
        val down = e.type == KeyEventType.KeyDown
        when {
            grabbed && down && (e.isConfirm() || e.isBack()) -> { h.drop(); true }
            grabbed && e.isConfirm() -> true
            grabbed && down && e.dpad() == Dpad.Up -> { h.move(-1); true }
            grabbed && down && e.dpad() == Dpad.Down -> { h.move(1); true }
            grabbed && e.dpad() != null -> true
            e.isConfirm() -> holdKeys.handle(down, h)
            else -> false
        }
    },
)

/** OK maintenu : un seul suivi à la fois (une seule ligne a le focus). */
private val holdKeys = HoldKeys()

private class HoldKeys {
    private val hold = OkHold()
    private val start = TimeSource.Monotonic.markNow()
    private fun now() = start.elapsedNow().inWholeMilliseconds

    var pending: RowHandlers? = null
        private set

    fun handle(down: Boolean, h: RowHandlers): Boolean {
        if (down) {
            if (hold.down(now())) pending = h
        } else {
            pending = null
            if (hold.up(now())) h.menu()
        }
        return true
    }

    fun tick() {
        val h = pending ?: return
        if (hold.shouldGrab(now())) { pending = null; h.grab() }
    }
}

/** Surveille l'OK maintenu de la télécommande (à poser une fois sur la page). */
@Composable
internal fun OkHoldWatcher() {
    LaunchedEffect(Unit) {
        while (true) {
            delay(50)
            holdKeys.tick()
        }
    }
}

@Composable
private fun RowPosition(index: Int, grabbed: Boolean) {
    val colors = Ls.colors
    Column(Modifier.width(24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        if (grabbed) LsText("▲▼", style = Ls.type.meta.copy(fontSize = 10.sp), color = colors.accent, maxLines = 1)
        LsText("${index + 1}", style = Ls.type.cardTitle.copy(fontSize = 14.sp, fontWeight = FontWeight.ExtraBold), color = if (grabbed) colors.accent else colors.dim, maxLines = 1)
    }
}

@Composable
private fun DragHandle(h: RowHandlers) {
    val colors = Ls.colors
    val t = SourcesText.current
    val handlers by rememberUpdatedState(h)
    Box(
        Modifier.size(28.dp, 40.dp).clip(RoundedCornerShape(8.dp)).semantics { contentDescription = t.dragHandle }
            .pointerInput(Unit) {
                detectDragGestures(
                    onDragStart = { handlers.drag(0f) },
                    onDragEnd = { handlers.dragEnd() },
                    onDragCancel = { handlers.dragEnd() },
                    onDrag = { change, amount -> change.consume(); handlers.drag(amount.y) },
                )
            },
        contentAlignment = Alignment.Center,
    ) {
        LsText("⋮⋮", style = Ls.type.meta.copy(fontSize = 16.sp, letterSpacing = (-3).sp), color = colors.dim, maxLines = 1)
    }
}

@Composable
internal fun SourceLogo(entry: SourceEntry, size: Int = 44) {
    val colors = Ls.colors
    val shape = RoundedCornerShape(10.dp)
    val logo = (entry as? SourceEntry.Addon)?.manifest?.logo?.takeIf { it.startsWith("http") }
    val brand = (entry as? SourceEntry.Media)?.server?.let { Color(SourcesLogic.brandColor(it.kind, it.debrid)) }
    Box(Modifier.size(size.dp).clip(shape).background(brand?.copy(alpha = 0.18f) ?: colors.surface2), contentAlignment = Alignment.Center) {
        when {
            logo != null -> LsImage(logo, null, Modifier.size(size.dp), contentScale = ContentScale.Fit)
            brand != null -> LsText(entry.name.take(1).uppercase(), style = Ls.type.cardTitle.copy(fontSize = 20.sp, fontWeight = FontWeight.ExtraBold), color = brand, maxLines = 1)
            else -> LsIcon(LsIcons.Layers, tint = colors.muted, size = 24.dp)
        }
    }
}

@Composable
private fun RowMeta(entry: SourceEntry, modifier: Modifier) {
    val t = SourcesText.current
    Column(modifier, verticalArrangement = Arrangement.spacedBy(2.dp)) {
        LsText(entry.name, style = Ls.type.body15.copy(fontSize = 15.sp, fontWeight = FontWeight.Bold), maxLines = 1)
        LsText(SourcesLogic.subtitle(entry, t), style = Ls.type.meta.copy(fontSize = 12.sp), color = Ls.colors.dim, maxLines = 1)
    }
}

/** Pastille d'état (`.src-dot`) : verte avec halo, orange, rouge, accent qui pulse pendant la vérification. */
@Composable
internal fun StatusDot(status: AddonStatus) {
    val colors = Ls.colors
    val color = when (status) {
        AddonStatus.Ok -> colors.success
        AddonStatus.Warn -> colors.warning
        AddonStatus.Error -> Color(0xFFFF6B6B)
        AddonStatus.Loading -> colors.accent
        AddonStatus.Unknown -> Color(0xFF6B6678)
    }
    val alpha = if (status == AddonStatus.Loading && !Ls.perf.reducedMotion) {
        rememberInfiniteTransition(label = "srcPulse").animateFloat(1f, 0.35f, infiniteRepeatable(tween(500), RepeatMode.Reverse), label = "srcPulseA").value
    } else 1f
    Box(
        Modifier.size(18.dp).padding(3.dp).graphicsLayer { this.alpha = alpha }
            .then(if (status == AddonStatus.Ok) Modifier.border(3.dp, colors.success.copy(alpha = 0.18f), CircleShape) else Modifier)
            .clip(CircleShape).background(color),
    )
}

@Composable
private fun MoreButton(onClick: () -> Unit) {
    val colors = Ls.colors
    val i = rememberLsInteraction()
    val t = SourcesText.current
    Box(
        Modifier.size(34.dp)
            .ring(LsRings.control(), 8.dp) { if (i.state.ringVisible) 1f else 0f }
            .clip(RoundedCornerShape(8.dp))
            .border(1.dp, if (i.state.hoverVisible || i.state.ringVisible) colors.accent else colors.line2, RoundedCornerShape(8.dp))
            .lsClickable(i, onClick, label = t.moreActions),
        contentAlignment = Alignment.Center,
    ) {
        LsIcon(LsIcons.Dots, tint = colors.text, size = 18.dp, contentDescription = t.moreActions)
    }
}
