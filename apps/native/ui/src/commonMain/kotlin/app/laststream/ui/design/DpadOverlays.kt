package app.laststream.ui.design

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.gestures.BringIntoViewSpec
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalFocusManager
import kotlinx.coroutines.delay
import kotlin.time.TimeMark
import kotlin.time.TimeSource

/** Touche maintenue : un pas au plus toutes les 90 ms, comme le web (sinon la liste file sans qu'on puisse viser). */
private const val HOLD_STEP_MS = 90L

/** Limite la répétition d'une flèche maintenue à un pas par [HOLD_STEP_MS]. */
internal class HoldLimiter {
    private var held: Any? = null
    private var since: TimeMark? = null

    /** Vrai si l'appui doit déplacer le focus ; faux pour une répétition trop rapide. */
    fun accept(key: Any): Boolean {
        val mark = since
        if (held == key && mark != null && mark.elapsedNow().inWholeMilliseconds < HOLD_STEP_MS) return false
        held = key
        since = TimeSource.Monotonic.markNow()
        return true
    }

    fun release() {
        held = null
    }
}

/**
 * Contenu d'un menu surgissant (`Popup`) : il a sa propre racine, donc ses propres flèches. Il devient la zone active
 * tant qu'il est ouvert et prend le focus à la télécommande.
 */
@Composable
fun PopupNav(content: @Composable () -> Unit) {
    val nav = LocalDpadNav.current
    val input = LocalInputMode.current
    val zone = remember { NavZone("menu surgissant") }
    DisposableEffect(zone) {
        nav.open(zone)
        onDispose { nav.close(zone) }
    }
    CompositionLocalProvider(LocalNavZone provides zone) {
        Box(Modifier.dpadFocusNavigation(nav, LocalFocusManager.current)) { content() }
    }
    LaunchedEffect(zone) {
        repeat(10) {
            if (!input.isRemote || zone.focus()) return@LaunchedEffect
            delay(32)
        }
    }
}

/**
 * Panneau ou bulle posé par-dessus la page dans la même fenêtre : tant que [active], les flèches y restent. Fermé, le
 * focus revient à l'élément qui l'a ouvert, sans attendre la fin de l'animation de sortie.
 */
@Composable
fun OverlayNav(name: String, active: Boolean = true, content: @Composable () -> Unit) {
    val nav = LocalDpadNav.current
    val input = LocalInputMode.current
    val zone = remember(name) { NavZone(name) }
    if (active) {
        DisposableEffect(nav, zone) {
            nav.open(zone)
            onDispose {
                nav.close(zone)
                if (input.isRemote && nav.current?.zone === zone) nav.top?.focus()
            }
        }
        LaunchedEffect(nav, zone) {
            repeat(10) {
                if (!input.isRemote || nav.current?.zone === zone || zone.focus()) return@LaunchedEffect
                delay(32)
            }
        }
    }
    CompositionLocalProvider(LocalNavZone provides zone, content = content)
}

/** Bande de l'écran où un élément choisi est à l'aise ; au-delà, la page le ramène au milieu (« centrage doux » du web). */
private const val COMFORT_START = 0.12f
private const val COMFORT_END = 0.86f

/** Défilement en TV : l'élément choisi revient au milieu de l'écran dès qu'il approche d'un bord. */
@OptIn(ExperimentalFoundationApi::class)
internal val TvBringIntoView = object : BringIntoViewSpec {
    override fun calculateScrollDistance(offset: Float, size: Float, containerSize: Float): Float = when {
        size >= containerSize * (COMFORT_END - COMFORT_START) -> if (offset in 0f..containerSize * COMFORT_START) 0f else offset - containerSize * COMFORT_START / 2f
        offset >= containerSize * COMFORT_START && offset + size <= containerSize * COMFORT_END -> 0f
        else -> offset - (containerSize - size) / 2f
    }
}
