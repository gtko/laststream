package app.laststream.ui.screens.browse

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.isSecondaryPressed
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.Strings
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.TitleSummary
import app.laststream.core.repo.AppGraph
import app.laststream.core.repo.AuthState
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsDialog
import app.laststream.ui.design.LsIcon
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsText
import app.laststream.ui.design.LsToastHost
import app.laststream.ui.design.LsToastState
import app.laststream.ui.design.isMenu
import app.laststream.ui.design.lsClickable
import app.laststream.ui.design.rememberLsInteraction
import app.laststream.ui.design.rememberToastState
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Navigator
import app.laststream.ui.nav.Route
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

val LocalCardContextHost = staticCompositionLocalOf<CardContextHost?> { null }

/**
 * Branche le clic droit bureau et les raccourcis clavier (touche Menu / Maj+F10) sur [LocalCardContextHost]
 * sans lire d'état Compose pendant la composition : zéro recomposition supplémentaire par pas de focus.
 */
@Composable
fun Modifier.cardContextTarget(
    title: TitleSummary,
    inContinue: Boolean = false,
    rowTitle: String? = null,
): Modifier {
    val host = LocalCardContextHost.current ?: return this
    return this
        .pointerInput(host, title.id, title.type, inContinue, rowTitle) {
            awaitPointerEventScope {
                while (true) {
                    val event = awaitPointerEvent()
                    if (event.type == PointerEventType.Press && event.buttons.isSecondaryPressed) {
                        event.changes.forEach { it.consume() }
                        host.open(title, inContinue, rowTitle)
                    }
                }
            }
        }
        .onKeyEvent { e ->
            val trigger = e.type == KeyEventType.KeyDown && (e.isMenu() || (e.key == Key.F10 && e.isShiftPressed))
            if (trigger) {
                host.open(title, inContinue, rowTitle)
                true
            } else {
                false
            }
        }
}

/**
 * Enveloppe de page (Accueil, Films, Séries) fournissant [LocalCardContextHost] et affichant le menu contextuel
 * et le dialogue « Pourquoi ce titre ? » dans un calque séparé (aucune recomposition des rangées).
 */
@Composable
fun CardContextOverlayHost(
    modifier: Modifier = Modifier,
    onHiddenChanged: (TitleSummary, Boolean) -> Unit = { _, _ -> },
    content: @Composable BoxScope.() -> Unit,
) {
    val host = remember { CardContextHost() }
    val toast = rememberToastState()
    DisposableEffect(host) { onDispose { host.dismiss() } }
    CompositionLocalProvider(LocalCardContextHost provides host) {
        Box(modifier.fillMaxSize()) {
            content()
            CardContextMenuLayer(host, toast, onHiddenChanged)
            LsToastHost(toast, Modifier.align(Alignment.BottomCenter))
        }
    }
}

@Composable
private fun CardContextMenuLayer(
    host: CardContextHost,
    toast: LsToastState,
    onHiddenChanged: (TitleSummary, Boolean) -> Unit,
) {
    val target by host.target.collectAsState()
    val why by host.why.collectAsState()
    if (target != null) {
        CardContextDialog(target!!, host, toast, onHiddenChanged)
    }
    if (why != null) {
        WhyTitleDialog(why!!, onDismiss = host::dismiss)
    }
}

@Composable
private fun CardContextDialog(
    target: CardContextTarget,
    host: CardContextHost,
    toast: LsToastState,
    onHiddenChanged: (TitleSummary, Boolean) -> Unit,
) {
    val graph = LocalAppGraph.current
    val nav = LocalNavigator.current
    val scope = rememberCoroutineScope()
    val clipboard = LocalClipboardManager.current
    val myList by graph.library.myList.collectAsState()
    val auth by graph.auth.state.collectAsState()
    val kid = (auth as? AuthState.SignedIn)?.profile?.kid == true
    var watched by remember(target.title.id, target.title.type) { mutableStateOf(false) }
    var hidden by remember(target.title.id, target.title.type) { mutableStateOf(false) }
    LaunchedEffect(target.title.id, target.title.type) {
        watched = runCatching { graph.watched.isWatched(target.title.type, target.title.id) }.getOrDefault(false)
        hidden = runCatching {
            graph.watched.hidden().any { it.id == target.title.id && it.type == target.title.type }
        }.getOrDefault(false)
    }
    val inMyList = myList.any { it.id == target.title.id && it.type == target.title.type }
    val flags = CardContextFlags(inMyList = inMyList, watched = watched, hidden = hidden, kidProfile = kid)
    val actions = remember(target, flags, Strings.current.code) { CardContextLogic.buildActions(target, flags) }

    LsDialog(visible = true, onDismiss = host::dismiss, title = target.title.title, maxWidth = 440.dp) {
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            actions.forEach { action ->
                ContextActionRow(action) {
                    executeCardContextAction(
                        action = action,
                        target = target,
                        flags = flags,
                        deps = ContextActionDeps(graph, nav, scope, host, toast, onHiddenChanged) { url ->
                            clipboard.setText(AnnotatedString(url))
                        },
                    )
                }
            }
        }
    }
}

private class ContextActionDeps(
    val graph: AppGraph,
    val nav: Navigator,
    val scope: CoroutineScope,
    val host: CardContextHost,
    val toast: LsToastState,
    val onHiddenChanged: (TitleSummary, Boolean) -> Unit,
    val copyText: (String) -> Unit,
)

private fun executeCardContextAction(
    action: CardContextAction,
    target: CardContextTarget,
    flags: CardContextFlags,
    deps: ContextActionDeps,
) {
    val title = target.title
    val en = Strings.current.code == "en"
    when (action.id) {
        CardContextActionId.Play, CardContextActionId.Resume -> {
            deps.host.dismiss()
            deps.nav.go(Route.Player(PlayRequest(title, title.resumeSeason, title.resumeEpisode, title.resumePositionSec ?: 0.0)))
        }
        CardContextActionId.Restart -> {
            deps.host.dismiss()
            deps.nav.go(Route.Player(PlayRequest(title, title.resumeSeason, title.resumeEpisode, 0.0)))
        }
        CardContextActionId.Share -> {
            deps.host.dismiss()
            deps.copyText(CardContextLogic.shareUrl(title))
            deps.toast.show(msg("Lien copié dans le presse-papiers", "Link copied to clipboard", en))
        }
        CardContextActionId.WhyThisTitle -> deps.host.showWhy(CardContextLogic.whyThisTitle(target, en))
        CardContextActionId.WatchWith -> {
            deps.host.dismiss()
            deps.nav.go(Route.Ensemble)
        }
        else -> executeAsyncContextAction(action.id, title, flags, deps, en)
    }
}

private fun executeAsyncContextAction(
    id: CardContextActionId,
    title: TitleSummary,
    flags: CardContextFlags,
    deps: ContextActionDeps,
    en: Boolean,
) {
    deps.host.dismiss()
    deps.scope.launch {
        when (id) {
            CardContextActionId.ToggleMyList -> {
                val next = !flags.inMyList
                runCatching { deps.graph.library.setInMyList(title, next) }
                deps.toast.show(if (next) msg("Ajouté à Ma liste", "Added to My List", en) else msg("Retiré de Ma liste", "Removed from My List", en))
            }
            CardContextActionId.ToggleWatched -> {
                val next = !flags.watched
                runCatching { deps.graph.watched.setWatched(title.type, title.id, null, next) }
                deps.toast.show(if (next) msg("Marqué comme vu", "Marked as watched", en) else msg("Marqué comme non vu", "Marked as unwatched", en))
            }
            CardContextActionId.Download -> enqueueCardDownload(title, deps, en)
            CardContextActionId.ToggleHidden -> {
                val next = !flags.hidden
                runCatching { deps.graph.watched.setHidden(title, next) }
                deps.onHiddenChanged(title, next)
                deps.toast.show(if (next) msg("Titre masqué de l’accueil", "Title hidden from Home", en) else msg("Titre réaffiché sur l’accueil", "Title restored to Home", en))
            }
            CardContextActionId.RemoveFromContinue -> {
                runCatching { deps.graph.library.removeFromContinue(title) }
                deps.toast.show(msg("Retiré de « Reprendre »", "Removed from Continue Watching", en))
            }
            else -> Unit
        }
    }
}

private suspend fun enqueueCardDownload(title: TitleSummary, deps: ContextActionDeps, en: Boolean) {
    val req = PlayRequest(title, title.resumeSeason, title.resumeEpisode)
    val source = runCatching { deps.graph.sources.streams(req).firstOrNull() }.getOrNull()
    if (source != null) {
        deps.graph.downloads.enqueue(req, source)
        deps.toast.show(msg("Téléchargement ajouté à la file", "Download added to queue", en))
    } else {
        deps.toast.show(msg("Aucune source disponible pour le téléchargement", "No source available for download", en))
    }
}

private fun msg(fr: String, enText: String, en: Boolean): String = if (en) enText else fr

@Composable
private fun ContextActionRow(action: CardContextAction, onClick: () -> Unit) {
    val colors = LocalLsColors.current
    val interaction = rememberLsInteraction()
    val shape = RoundedCornerShape(12.dp)
    val bg = when {
        interaction.state.active -> colors.surface2
        action.selected -> colors.accent.copy(alpha = 0.12f)
        else -> colors.bg.copy(alpha = 0.45f)
    }
    val fg = when {
        action.destructive -> colors.accent
        action.selected -> colors.accent
        else -> colors.text
    }
    Row(
        Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(bg)
            .border(1.dp, if (interaction.state.active) colors.accent else colors.line, shape)
            .lsClickable(interaction, onClick, label = action.label)
            .padding(horizontal = 14.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        LsIcon(iconFor(action), tint = fg, size = 18.dp)
        LsText(action.label, style = LocalLsType.current.body15, color = fg, maxLines = 1)
    }
}

private fun iconFor(action: CardContextAction): ImageVector = when (action.id) {
    CardContextActionId.Play, CardContextActionId.Resume -> LsIcons.Play
    CardContextActionId.Restart -> LsIcons.Back
    CardContextActionId.ToggleMyList -> if (action.selected) LsIcons.Check else LsIcons.Plus
    CardContextActionId.ToggleWatched -> LsIcons.Check
    CardContextActionId.Download -> LsIcons.Download
    CardContextActionId.Share -> LsIcons.Share
    CardContextActionId.WhyThisTitle -> LsIcons.Info
    CardContextActionId.WatchWith -> LsIcons.Users
    CardContextActionId.ToggleHidden -> if (action.selected) LsIcons.Eye else LsIcons.EyeOff
    CardContextActionId.RemoveFromContinue -> LsIcons.Close
}

@Composable
private fun WhyTitleDialog(explanation: WhyTitleExplanation, onDismiss: () -> Unit) {
    val en = Strings.current.code == "en"
    LsDialog(
        visible = true,
        onDismiss = onDismiss,
        title = if (en) "Why \"${explanation.title}\"?" else "Pourquoi « ${explanation.title} » ?",
        maxWidth = 460.dp,
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            explanation.reasons.forEach { reason ->
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.Top) {
                    LsIcon(LsIcons.Info, tint = LocalLsColors.current.accent, size = 16.dp)
                    LsText(reason, style = LocalLsType.current.body15, color = LocalLsColors.current.soft)
                }
            }
            Row(Modifier.fillMaxWidth().padding(top = 8.dp), horizontalArrangement = Arrangement.End) {
                LsButton(Strings.current.close, onDismiss, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
            }
        }
    }
}
