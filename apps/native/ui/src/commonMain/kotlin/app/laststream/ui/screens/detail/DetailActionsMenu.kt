package app.laststream.ui.screens.detail

import app.laststream.ui.design.PopupNav
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Popup
import androidx.compose.ui.window.PopupPositionProvider
import androidx.compose.ui.window.PopupProperties
import app.laststream.core.i18n.Strings
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsIcon
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsText
import app.laststream.ui.design.lsClickable
import app.laststream.ui.design.rememberLsInteraction

internal data class OverflowMenuItem(
    val icon: ImageVector,
    val label: String,
    val active: Boolean = false,
    val onClick: () -> Unit,
)

/** Construit les entrées du menu « ••• » (actions moins fréquentes rangées hors de la rangée principale). */
internal fun buildOverflowMenuItems(
    model: ActionsModel,
    handlers: ActionsHandlers,
    openUri: (String) -> Unit,
): List<OverflowMenuItem> = buildList {
    addPlaybackOverflowItems(model, handlers, openUri)
    addTrackingOverflowItems(model, handlers)
    addUtilityOverflowItems(model, handlers)
}

private fun MutableList<OverflowMenuItem>.addPlaybackOverflowItems(
    model: ActionsModel,
    handlers: ActionsHandlers,
    openUri: (String) -> Unit,
) {
    val s = Strings.current
    model.trailerKey?.let { key ->
        val onTrailer: () -> Unit = handlers.onTrailer ?: { runCatching { openUri(TrailerSelector.watchUrl(key)) } }
        add(OverflowMenuItem(LsIcons.Play, s.trailer, onClick = onTrailer))
    }
    add(OverflowMenuItem(LsIcons.Layers, s.sources, onClick = handlers.onSources))
}

private fun MutableList<OverflowMenuItem>.addTrackingOverflowItems(
    model: ActionsModel,
    handlers: ActionsHandlers,
) {
    model.watched?.let { on ->
        add(OverflowMenuItem(LsIcons.Check, if (on) DetailStrings.watched else DetailStrings.markWatched, active = on, onClick = handlers.onToggleWatched))
    }
    val followLabel = if (model.following) DetailStrings.unfollow else DetailStrings.follow
    add(OverflowMenuItem(if (model.following) LsIcons.BellOn else LsIcons.Bell, followLabel, active = model.following, onClick = handlers.onToggleFollow))
    handlers.onVfWatch?.let { onVf ->
        val label = if (model.vfAlertActive) tx("Rappel VF actif", "Dub alert active") else tx("Prévenir quand la VF sort", "Notify when dub releases")
        add(OverflowMenuItem(if (model.vfAlertActive) LsIcons.BellOn else LsIcons.Bell, label, active = model.vfAlertActive, onClick = onVf))
    }
}

private fun MutableList<OverflowMenuItem>.addUtilityOverflowItems(
    model: ActionsModel,
    handlers: ActionsHandlers,
) {
    handlers.onWhy?.let { onWhy ->
        add(OverflowMenuItem(LsIcons.Info, tx("Pourquoi ce titre ?", "Why this title?"), onClick = onWhy))
    }
    handlers.onToggleHide?.let { onHide ->
        val label = if (model.hidden) tx("Réafficher ce titre", "Unhide title") else tx("Masquer ce titre", "Hide title")
        add(OverflowMenuItem(if (model.hidden) LsIcons.Eye else LsIcons.EyeOff, label, active = model.hidden, onClick = onHide))
    }
}

/** Menu déroulant ancré sous (ou au-dessus) du bouton « ••• » de la fiche. */
@Composable
internal fun DetailActionsMenu(
    expanded: Boolean,
    model: ActionsModel,
    handlers: ActionsHandlers,
    onDismiss: () -> Unit,
) {
    if (!expanded) return
    val uri = LocalUriHandler.current
    val items = buildOverflowMenuItems(model, handlers) { uri.openUri(it) }
    val colors = Ls.colors
    val shape = RoundedCornerShape(14.dp)
    val gapPx = with(LocalDensity.current) { 8.dp.roundToPx() }
    val provider = remember(gapPx) { OverflowMenuPositionProvider(gapPx) }
    Popup(
        popupPositionProvider = provider,
        onDismissRequest = onDismiss,
        properties = PopupProperties(focusable = true),
    ) {
        PopupNav {
            Column(
                Modifier
                    .widthIn(min = 240.dp, max = 300.dp)
                    .clip(shape)
                    .background(colors.surface.copy(alpha = 0.98f))
                    .border(1.dp, colors.line2, shape)
                    .padding(6.dp),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                for (item in items) {
                    OverflowMenuRow(item) {
                        onDismiss()
                        item.onClick()
                    }
                }
            }
        }
    }
}

@Composable
private fun OverflowMenuRow(item: OverflowMenuItem, onClick: () -> Unit) {
    val colors = Ls.colors
    val interaction = rememberLsInteraction()
    val highlighted = interaction.state.hoverVisible || interaction.state.ringVisible
    val fg = if (item.active) colors.accent else colors.text
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .background(if (highlighted) colors.surface2 else Color.Transparent)
            .lsClickable(interaction, onClick, label = item.label)
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        LsIcon(item.icon, tint = fg, size = 18.dp)
        LsText(item.label, style = Ls.type.body15, color = fg, maxLines = 1)
    }
}

private class OverflowMenuPositionProvider(private val gapPx: Int) : PopupPositionProvider {
    override fun calculatePosition(
        anchorBounds: IntRect,
        windowSize: IntSize,
        layoutDirection: LayoutDirection,
        popupContentSize: IntSize,
    ): IntOffset {
        val desiredX = anchorBounds.left
        val maxX = (windowSize.width - popupContentSize.width - gapPx).coerceAtLeast(0)
        val x = desiredX.coerceIn(minOf(gapPx, maxX), maxX)
        val belowY = anchorBounds.bottom + gapPx
        val fitsBelow = belowY + popupContentSize.height + gapPx <= windowSize.height
        val aboveY = (anchorBounds.top - popupContentSize.height - gapPx).coerceAtLeast(gapPx)
        val y = if (fitsBelow) belowY else aboveY
        return IntOffset(x, y)
    }
}
