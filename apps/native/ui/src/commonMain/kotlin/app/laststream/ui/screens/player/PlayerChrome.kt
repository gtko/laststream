package app.laststream.ui.screens.player

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.model.CastMember
import app.laststream.player.PlayerState
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsPlayerIcons
import app.laststream.ui.design.LsText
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

/** Écran de pause : vidéo en pause et commandes masquées (lit `paused` au plus près). */
@Composable
internal fun PauseLayer(ps: State<PlayerState>, uiShown: Boolean, logo: String?, title: String, episodeLine: String?, synopsis: String?, cast: List<CastMember> = emptyList()) {
    val paused by remember { derivedStateOf { ps.value.paused } }
    AnimatedVisibility(paused && !uiShown, enter = fadeIn(tween(400)), exit = fadeOut(tween(200))) {
        Box(Modifier.fillMaxSize()) {
            PauseOverlay(logo, title, episodeLine, synopsis)
            // « Qui est à l'écran » en pause : le casting du titre (sans reconnaissance des visages).
            if (cast.isNotEmpty()) PauseCast(cast, Modifier.align(Alignment.BottomEnd))
        }
    }
}

/**
 * Barre du haut (`.lp-top`) : Retour (`.lp-close`, transparent), titre et épisode (`.lp-heading`), puis les icônes de
 * droite (`.lp-top-r`, écart de 4) fournies par [actions].
 */
@Composable
internal fun TopBar(title: String, sub: String?, hPad: androidx.compose.ui.unit.Dp, onBack: () -> Unit, transparentTitle: Boolean = false, actions: @Composable () -> Unit = {}) {
    val d = TopDims.of(Ls.metrics.isMobile)
    Row(
        Modifier.fillMaxWidth().padding(horizontal = hPad, vertical = d.vPad),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(d.gap),
    ) {
        PlayerButton(LsPlayerIcons.Back, tx("Retour (Échap)", "Back (Esc)"), onBack, size = d.back)
        Column(Modifier.weight(1f)) { if (!transparentTitle) Heading(title, sub, d) }
        Row(horizontalArrangement = Arrangement.spacedBy(d.actionsGap), verticalAlignment = Alignment.CenterVertically) { actions() }
    }
}

/** Mesures de la barre du haut : téléphone (player-ui.css @media max-width 720px) ou grand écran. */
internal class TopDims(val vPad: Dp, val gap: Dp, val back: Dp, val actionsGap: Dp, val title: Float, val sub: Float) {
    companion object {
        private val MOBILE = TopDims(8.dp, 2.dp, 40.dp, 0.dp, 17f, 13f)
        private val LARGE = TopDims(22.dp, 16.dp, 48.dp, 4.dp, 22f, 15f)
        fun of(mobile: Boolean): TopDims = if (mobile) MOBILE else LARGE
    }
}

@Composable
private fun Heading(title: String, sub: String?, d: TopDims) {
    val colors = Ls.colors
    LsText(title, style = Ls.type.heroTitle.copy(fontSize = d.title.sp, letterSpacing = 0.sp, fontWeight = FontWeight.ExtraBold), color = colors.text, maxLines = 1)
    if (sub != null) LsText(sub, Modifier.padding(top = 2.dp), style = Ls.type.body15.copy(fontSize = d.sub.sp, fontWeight = FontWeight.SemiBold), color = colors.soft, maxLines = 1)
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
    Row(
        Modifier.align(Alignment.Center).graphicsLayer { alpha = a },
        horizontalArrangement = Arrangement.spacedBy(64.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        PlayerButton(LsPlayerIcons.Back10, tx("Reculer de 10 s", "Back 10 s"), { onSeek(-PlayerRemote.STEP_SEC) }, size = 64.dp, iconSize = 30.dp, background = bg, bordered = true)
        PlayerButton(if (paused) LsPlayerIcons.Play else LsPlayerIcons.Pause, tx("Lecture / pause (Espace)", "Play / pause (Space)"), onToggle, size = 92.dp, iconSize = 42.dp, background = bg, bordered = true)
        PlayerButton(LsPlayerIcons.Fwd10, tx("Avancer de 10 s", "Forward 10 s"), { onSeek(PlayerRemote.STEP_SEC) }, size = 64.dp, iconSize = 30.dp, background = bg, bordered = true)
    }
}

