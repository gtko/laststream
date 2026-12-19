package app.laststream.ui.screens.player

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.remember
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.dp
import app.laststream.core.model.PlayRequest
import app.laststream.core.repo.AppGraph
import app.laststream.player.PlayerEngine
import app.laststream.player.PlayerState
import app.laststream.ui.nav.Navigator
import app.laststream.ui.nav.Route
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest

/** Titre lu, au format du dépôt des visages (casting de la fiche compris). */
internal fun whoTitle(request: PlayRequest, extras: PlayerExtras) = WhoLogic.title(request, extras.cast, WhoLogic.animated(extras.genres))

/**
 * « Qui est à l'écran ? » ouvert ou refermé (touche I, bouton du panneau). Sans reconnaissance sur l'appareil (TV modeste,
 * moteur absent), le panneau du casting s'ouvre à la place : renvoie faux.
 */
internal fun whoToggle(who: WhoController, engine: PlayerEngine, request: PlayRequest, extras: PlayerExtras): Boolean {
    if (!who.available) return false
    if (who.open) { who.close(); return true }
    engine.setPaused(true)
    who.analyze(whoTitle(request, extras), WhoLogic.animated(extras.genres))
    return true
}

/**
 * Effets de « Qui est à l'écran ? » : analyse automatique après [WhoLogic.PAUSE_DELAY_MS] de pause (si le réglage et
 * l'appareil le permettent, aucun panneau ouvert), fermeture à la reprise ou après un déplacement, portraits du casting
 * préparés pendant la lecture.
 */
@Composable
internal fun WhoEffects(who: WhoController, state: State<PlayerState>, request: () -> PlayRequest, extras: PlayerExtras, idle: () -> Boolean) {
    LaunchedEffect(who) {
        snapshotFlow { state.value.paused to state.value.positionSec }.collectLatest { (paused, pos) ->
            who.follow(pos, paused)
            if (who.autoOnPause(paused, state.value.started, idle())) {
                delay(WhoLogic.PAUSE_DELAY_MS)
                who.analyze(whoTitle(request(), extras), WhoLogic.animated(extras.genres), auto = true)
            }
        }
    }
    LaunchedEffect(who, extras.cast) {
        delay(WhoLogic.WARM_AFTER_MS)
        if (state.value.started && extras.cast.isNotEmpty()) who.warm(whoTitle(request(), extras))
    }
}

/** Calque complet par-dessus l'image en pause : visages et panneau de gauche (fondu et glissé à l'ouverture). */
@Composable
internal fun WhoLayer(who: WhoController, graph: AppGraph, nav: Navigator, extras: PlayerExtras, focus: FocusRequester, remote: Boolean = false, wholeCast: () -> Unit) {
    val appear = remember { Animatable(0f) }
    LaunchedEffect(Unit) {
        if (remote) runCatching { focus.requestFocus() }
        appear.animateTo(1f, tween(250))
    }
    val actions = remember(graph, nav) {
        WhoActions(
            filmography = { id -> graph.discovery.person(id).popular },
            openTitle = { t -> nav.go(Route.Detail(t.type, t.id)) },
            wholeCast = wholeCast,
            close = { who.close() },
        )
    }
    Box(Modifier.fillMaxSize()) {
        WhoFaces(who)
        WhoSide(
            who, extras.cast, actions, focus,
            Modifier.align(Alignment.TopStart).graphicsLayer { alpha = appear.value; translationX = -12.dp.toPx() * (1f - appear.value) },
        )
    }
}
