package app.laststream.ui.screens.player

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.State
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.path
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.model.CastMember
import app.laststream.player.PlayerState
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsIcon
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsPlayerIcons
import app.laststream.ui.design.LsRings
import app.laststream.ui.design.LsText
import app.laststream.ui.design.lsClickable
import app.laststream.ui.design.rememberLsInteraction
import app.laststream.ui.design.ring
import app.laststream.ui.screens.detail.tx

// Habillage du lecteur (`.lp-top`, `.lp-center`, écran de pause), sorti de PlayerScreen.kt.

/** « S1 · É2 · Titre de l'épisode » pour une série, null pour un film. */
internal fun episodeLine(session: PlayerSession): String? {
    val r = session.request
    val s = r.season ?: return null
    val e = r.episode ?: return null
    val name = session.currentEpisode?.title?.takeIf { it.isNotBlank() }
    return listOfNotNull("S$s", tx("É", "E") + e, name).joinToString(" · ")
}

/** Étape de préparation : 0 sources, 1 connexion, 2 mémoire tampon. */
internal fun loadingStep(phase: PlayerPhase, ps: State<PlayerState>): Int = when {
    phase == PlayerPhase.Searching -> 0
    ps.value.bufferedAheadSec > 0 || ps.value.durationSec > 0 -> 2
    else -> 1
}

/** Écran de pause : vidéo en pause et commandes masquées (lit `paused` au plus près). Aucun masque en pointillés sur les visages. */
@Composable
internal fun PauseLayer(
    ps: State<PlayerState>,
    uiShown: Boolean,
    logo: String?,
    title: String,
    episodeLine: String?,
    synopsis: String?,
    cast: List<CastMember> = emptyList(),
    facesCount: Int = 0,
    onPerson: (String) -> Unit = {},
    onOpenWho: (() -> Unit)? = null,
) {
    val paused by remember { derivedStateOf { ps.value.paused } }
    AnimatedVisibility(paused && !uiShown, enter = fadeIn(tween(400)), exit = fadeOut(tween(200))) {
        Box(Modifier.fillMaxSize()) {
            PauseOverlay(logo, title, episodeLine, synopsis)
            if (cast.isNotEmpty()) PauseCast(cast, Modifier.align(Alignment.BottomEnd), facesCount, onPerson, onOpenWho)
        }
    }
}

/** Barre du haut (`.lp-top`) : Retour, titre et épisode, dialogues, social, casting, réglages. */
@Composable
internal fun TopBar(
    title: String,
    sub: String?,
    hPad: androidx.compose.ui.unit.Dp,
    showActions: Boolean,
    onBack: () -> Unit,
    onSettings: () -> Unit,
    settingsOpen: Boolean = false,
    transparentTitle: Boolean = false,
    onSocial: () -> Unit = {},
    socialOpen: Boolean = false,
    onWho: () -> Unit = {},
    whoOpen: Boolean = false,
    onDialog: () -> Unit = {},
    dialogOpen: Boolean = false,
    onMinimize: (() -> Unit)? = null,
) {
    val colors = Ls.colors
    val metrics = Ls.metrics
    Row(
        Modifier.fillMaxWidth().padding(horizontal = hPad, vertical = 22.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        PlayerButton(LsPlayerIcons.Back, tx("Retour (Échap)", "Back (Esc)"), onBack)
        Column(Modifier.weight(1f)) {
            if (!transparentTitle) {
                val size = if (metrics.isMobile) 17f else 22f
                LsText(title, style = Ls.type.heroTitle.copy(fontSize = size.sp, letterSpacing = 0.sp), color = colors.text, maxLines = 1)
                if (sub != null) LsText(sub, Modifier.padding(top = 2.dp), style = Ls.type.body15.copy(fontSize = 14.sp, fontWeight = FontWeight.SemiBold), color = colors.muted, maxLines = 1)
            }
        }
        if (showActions) {
            TopBarActions(
                onMinimize = onMinimize,
                onDialog = onDialog,
                dialogOpen = dialogOpen,
                onSocial = onSocial,
                socialOpen = socialOpen,
                onWho = onWho,
                whoOpen = whoOpen,
                onSettings = onSettings,
                settingsOpen = settingsOpen,
            )
        }
    }
}

@Composable
private fun TopBarActions(
    onMinimize: (() -> Unit)? = null,
    onDialog: () -> Unit = {},
    dialogOpen: Boolean = false,
    onSocial: () -> Unit = {},
    socialOpen: Boolean = false,
    onWho: () -> Unit = {},
    whoOpen: Boolean = false,
    onSettings: () -> Unit = {},
    settingsOpen: Boolean = false,
) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        if (onMinimize != null) PlayerButton(LsPlayerIcons.FullExit, tx("Réduire en miniature", "Minimize to mini-player"), onMinimize)
        PlayerButton(LsIcons.Search, tx("Chercher une réplique (D)", "Search dialogue (D)"), onDialog, active = dialogOpen)
        PlayerButton(LsIcons.Users, tx("Social · Avec qui ?", "Social · Watching with"), onSocial, active = socialOpen)
        PlayerButton(WhoReticleIcon, tx("Qui est à l’écran ? (I)", "Who’s on screen? (I)"), onWho, active = whoOpen)
        PlayerButton(LsPlayerIcons.Gear, tx("Réglages (vitesse, options)", "Settings (speed, options)"), onSettings, active = settingsOpen)
    }
}

/** Retour visuel animé pour les actions clavier / lecture (play/pause, volume, vitesse, ±10 s). */
@Immutable
internal data class HudFeedback(
    val id: Long,
    val label: String,
    val icon: ImageVector? = null,
    val progress: Float? = null,
)

/** Pastille centrale en verre affichée brièvement lors d'un changement (lecture/pause, volume, vitesse). */
@Composable
internal fun BoxScope.HudFeedbackBadge(feedback: HudFeedback?) {
    val colors = Ls.colors
    AnimatedVisibility(
        visible = feedback != null,
        modifier = Modifier.align(Alignment.TopCenter).padding(top = 86.dp),
        enter = fadeIn(tween(140)) + scaleIn(tween(160), initialScale = 0.9f),
        exit = fadeOut(tween(220)) + scaleOut(tween(180), targetScale = 0.94f),
    ) {
        val fb = feedback ?: return@AnimatedVisibility
        Row(
            Modifier
                .clip(RoundedCornerShape(14.dp))
                .background(Color(0xE6110F18))
                .border(1.dp, colors.onMedia.copy(alpha = 0.14f), RoundedCornerShape(14.dp))
                .padding(horizontal = 16.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            if (fb.icon != null) LsIcon(fb.icon, tint = colors.accent, size = 20.dp)
            LsText(fb.label, style = Ls.type.body15.copy(fontSize = 14.5.sp, fontWeight = FontWeight.Bold), color = colors.text, maxLines = 1)
            if (fb.progress != null) {
                Box(Modifier.width(84.dp).height(5.dp).clip(RoundedCornerShape(3.dp)).background(colors.onMedia.copy(alpha = 0.22f))) {
                    Box(Modifier.fillMaxWidth(fb.progress.coerceIn(0f, 1f)).height(5.dp).clip(RoundedCornerShape(3.dp)).background(colors.accent))
                }
            }
        }
    }
}

/** Indicateur discret « Mode cinéma » en haut à droite (`createCinemaIndicator` dans `cinemaView.ts`). */
@Composable
internal fun BoxScope.CinemaIndicatorPill(active: Boolean, uiShown: Boolean) {
    val colors = Ls.colors
    AnimatedVisibility(
        visible = active,
        modifier = Modifier.align(Alignment.TopEnd).padding(top = if (uiShown) 78.dp else 22.dp, end = 24.dp),
        enter = fadeIn(tween(200)),
        exit = fadeOut(tween(200)),
    ) {
        Row(
            Modifier
                .clip(RoundedCornerShape(18.dp))
                .background(colors.bg.copy(alpha = 0.62f))
                .border(1.dp, colors.onMedia.copy(alpha = 0.12f), RoundedCornerShape(18.dp))
                .padding(horizontal = 12.dp, vertical = 7.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            LsIcon(LsIcons.Film, tint = colors.accent, size = 15.dp)
            LsText(tx("Mode cinéma", "Cinema mode"), style = Ls.type.cardMeta.copy(fontSize = 12.sp, fontWeight = FontWeight.Bold), color = colors.soft, maxLines = 1)
        }
    }
}

internal fun reactLabel(): String = tx("Réagir ici", "React here")

/** Bouton accent « Réagir ici » de la barre inférieure (`social-player.css`). */
@Composable
internal fun ReactAccentButton(active: Boolean, showLabel: Boolean, onClick: () -> Unit) {
    val colors = Ls.colors
    val i = rememberLsInteraction()
    val ringStyle = LsRings.control()
    val label = reactLabel()
    Row(
        Modifier
            .ring(ringStyle, 12.dp) { if (i.state.ringVisible || active) 1f else 0f }
            .clip(RoundedCornerShape(12.dp))
            .background(if (i.state.hoverVisible) colors.accent.copy(alpha = 0.92f) else colors.accent)
            .lsClickable(i, onClick, label = label)
            .defaultMinSize(minWidth = 40.dp, minHeight = 40.dp)
            .padding(horizontal = if (showLabel) 14.dp else 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(7.dp),
    ) {
        LsIcon(SmileyReactIcon, tint = colors.onAccent, size = 18.dp, contentDescription = if (showLabel) null else label)
        if (showLabel) LsText(label, style = Ls.type.body15.copy(fontSize = 13.5.sp, fontWeight = FontWeight.Bold), color = colors.onAccent, maxLines = 1)
    }
}

/** Icône « Qui est à l'écran ? » (visage dans un cadre de visée, `WHO_ICON` dans `ui.ts`). */
internal val WhoReticleIcon: ImageVector by lazy {
    ImageVector.Builder("WhoReticle", 24.dp, 24.dp, 24f, 24f).apply {
        val stroke = SolidColor(Color.White)
        path(stroke = stroke, strokeLineWidth = 2f, strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round) {
            moveTo(3f, 8f); verticalLineTo(5f); curveTo(3f, 3.9f, 3.9f, 3f, 5f, 3f); horizontalLineTo(8f)
            moveTo(16f, 3f); horizontalLineTo(19f); curveTo(20.1f, 3f, 21f, 3.9f, 21f, 5f); verticalLineTo(8f)
            moveTo(21f, 16f); verticalLineTo(19f); curveTo(21f, 20.1f, 20.1f, 21f, 19f, 21f); horizontalLineTo(16f)
            moveTo(8f, 21f); horizontalLineTo(5f); curveTo(3.9f, 21f, 3f, 20.1f, 3f, 19f); verticalLineTo(16f)
            moveTo(15f, 10f); arcTo(3f, 3f, 0f, true, true, 9f, 10f); arcTo(3f, 3f, 0f, true, true, 15f, 10f)
            moveTo(7f, 18f); curveTo(7.8f, 15.7f, 9.7f, 14.5f, 12f, 14.5f); curveTo(14.3f, 14.5f, 16.2f, 15.7f, 17f, 18f)
        }
    }.build()
}

/** Icône smiley « Réagir ici » (`REACT_ICON` dans `ui.ts`). */
internal val SmileyReactIcon: ImageVector by lazy {
    ImageVector.Builder("SmileyReact", 24.dp, 24.dp, 24f, 24f).apply {
        val stroke = SolidColor(Color.White)
        path(stroke = stroke, strokeLineWidth = 2f, strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round) {
            moveTo(21f, 12f); arcTo(9f, 9f, 0f, true, true, 3f, 12f); arcTo(9f, 9f, 0f, true, true, 21f, 12f)
            moveTo(8.5f, 14.5f); curveTo(9.8f, 16.5f, 14.2f, 16.5f, 15.5f, 14.5f)
            moveTo(9f, 9.5f); horizontalLineTo(9.1f)
            moveTo(15f, 9.5f); horizontalLineTo(15.1f)
        }
    }.build()
}

/** Icône crochets `[-]` « Marquer un segment » (`MARK_ICON` dans `ui.ts`). */
internal val MarkBracketsIcon: ImageVector by lazy {
    ImageVector.Builder("MarkBrackets", 24.dp, 24.dp, 24f, 24f).apply {
        val stroke = SolidColor(Color.White)
        path(stroke = stroke, strokeLineWidth = 2f, strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round) {
            moveTo(8f, 4f); horizontalLineTo(5f); verticalLineTo(20f); horizontalLineTo(8f)
            moveTo(16f, 4f); horizontalLineTo(19f); verticalLineTo(20f); horizontalLineTo(16f)
            moveTo(9f, 12f); horizontalLineTo(15f)
        }
    }.build()
}

/** Boutons centraux (`.lp-center`) : −10 s, lecture / pause, +10 s ; au doigt, ou à la souris quand la vidéo est en pause. */
@Composable
internal fun androidx.compose.foundation.layout.BoxScope.CenterButtons(ps: State<PlayerState>, shown: Boolean, touch: Boolean, onToggle: () -> Unit, onSeek: (Double) -> Unit) {
    val paused by remember { derivedStateOf { ps.value.paused } }
    val visible = shown && (touch || paused)
    val a by animateFloatAsState(if (visible) 1f else 0f, tween(300), label = "center")
    if (a <= 0f) return
    val colors = Ls.colors
    val bg = colors.bg.copy(alpha = 0.55f)
    val scale = 0.94f + 0.06f * a
    Row(
        Modifier.align(Alignment.Center).graphicsLayer { alpha = a; scaleX = scale; scaleY = scale },
        horizontalArrangement = Arrangement.spacedBy(if (Ls.metrics.isMobile) 32.dp else 72.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        PlayerButton(LsPlayerIcons.Back10, tx("Reculer de 10 s", "Back 10 s"), { onSeek(-PlayerRemote.STEP_SEC) }, size = 64.dp, iconSize = 30.dp, background = bg, bordered = true)
        PlayerButton(if (paused) LsPlayerIcons.Play else LsPlayerIcons.Pause, tx("Lecture / pause (Espace)", "Play / pause (Space)"), onToggle, size = 92.dp, iconSize = 42.dp, background = bg, bordered = true)
        PlayerButton(LsPlayerIcons.Fwd10, tx("Avancer de 10 s", "Forward 10 s"), { onSeek(PlayerRemote.STEP_SEC) }, size = 64.dp, iconSize = 30.dp, background = bg, bordered = true)
    }
}

