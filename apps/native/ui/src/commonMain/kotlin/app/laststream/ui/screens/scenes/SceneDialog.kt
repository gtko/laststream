package app.laststream.ui.screens.scenes

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.DiscoveryText
import app.laststream.core.i18n.Strings
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.SceneDef
import app.laststream.core.model.SceneFilm
import app.laststream.core.model.Scenes
import app.laststream.core.repo.TonightRepository
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsDialog
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsSkeleton
import app.laststream.ui.design.LsText
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.discover.rememberLoad
import app.laststream.ui.screens.discover.wallClockMs
import kotlinx.coroutines.launch

/** Lecture d'une scène : moment de la réplique (null : le film part du début), pause à la fin de la scène, scène marquée vue. */
suspend fun scenePlay(repo: TonightRepository, film: SceneFilm, now: Long): Pair<PlayRequest, Boolean> {
    val at = runCatching { repo.sceneMoment(film) }.getOrNull()
    repo.markSceneSeen(film.def.id, now)
    val window = at?.let { Scenes.window(film.def, it) }
    return PlayRequest(film.title, startSec = (window?.start ?: 0).toDouble(), pauseAtSec = window?.stop?.toDouble()) to (at != null)
}

/**
 * Fenêtre d'une scène (`.sc-modal`) : image du film, réplique, film et année ; « Lire la scène » cherche le moment de la
 * réplique puis lance la lecture, « Voir le film » ouvre la fiche.
 */
@Composable
fun SceneDialog(scene: SceneDef?, onDismiss: () -> Unit) {
    var last by remember { mutableStateOf(scene) }
    if (scene != null) last = scene
    val s = last ?: return
    LsDialog(scene != null, onDismiss, title = listOfNotNull(s.t, s.year.toString()).joinToString(" · "), maxWidth = 640.dp) {
        SceneBody(s, onDismiss)
    }
}

@Composable
private fun SceneBody(s: SceneDef, onDismiss: () -> Unit) {
    val graph = LocalAppGraph.current
    val nav = LocalNavigator.current
    val text = DiscoveryText.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val scope = rememberCoroutineScope()
    val film = rememberLoad(s.id) { listOfNotNull(SceneMediaCache.resolve(graph, s)) }
    var locating by remember(s.id) { mutableStateOf(false) }
    val resolved = film.value?.firstOrNull()
    val f = resolved?.film
    val shape = RoundedCornerShape(12.dp)
    if (film.loading) LsSkeleton(Modifier.fillMaxWidth().aspectRatio(16f / 9f)) else if (f != null) {
        LsImage(resolved.backdropUrl ?: f.title.backdropUrl ?: f.title.posterUrl, f.title.title, Modifier.fillMaxWidth().aspectRatio(16f / 9f).clip(shape))
    }
    LsText("« " + Scenes.line(s, Strings.current.code) + " »", style = type.body15.copy(fontSize = 20.sp, fontStyle = FontStyle.Italic))
    when {
        locating -> LsText(text.locating, style = type.bodySmall, color = colors.muted)
        film.value != null && f == null || film.error != null -> LsText(text.sceneUnavailable, style = type.bodySmall, color = colors.danger)
    }
    if (f != null) {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            LsButton(text.playScene, {
                locating = true
                scope.launch {
                    val (req, _) = scenePlay(graph.tonight, f, wallClockMs())
                    locating = false
                    onDismiss()
                    nav.go(Route.Player(req))
                }
            }, enabled = !locating)
            LsButton(text.watchFilm, { onDismiss(); nav.go(Route.Detail(f.title.type, f.title.id)) }, kind = LsButtonKind.Ghost)
        }
    }
}
