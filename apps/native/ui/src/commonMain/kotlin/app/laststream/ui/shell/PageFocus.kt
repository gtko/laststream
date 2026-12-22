package app.laststream.ui.shell

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.focusTarget
import androidx.compose.ui.focus.onFocusChanged
import app.laststream.ui.design.LocalDpadNav
import app.laststream.ui.design.LocalInputMode
import app.laststream.ui.design.LocalNavZone
import app.laststream.ui.design.LsDurations
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest

/** Le temps laissé à une page pour poser elle-même son focus d'arrivée (fin du fondu et premières données). */
private const val ARRIVAL_MS = LsDurations.MED + 400L

/** Le temps laissé à la page qui vient de perdre l'élément choisi (carte retirée, fenêtre fermée) pour le remplacer. */
private const val RECOVERY_MS = 120L

/** Focus propre de la page, lu seulement dans les gestionnaires. */
private class SelfFocus {
    var allowed = false
    var direct = false
    var any = false
}

/**
 * Filet de focus d'une page : à la télécommande, il y a toujours un élément choisi. Si la page n'en pose aucun à
 * l'arrivée, ou si l'élément choisi disparaît, le plus proche de sa place prend la suite (voir
 * `NavZone.focus`) ; sans aucun élément focalisable, la page prend le focus elle-même pour que Retour arrive encore. Elle n'est
 * jamais une cible des flèches.
 */
@Composable
internal fun PageFocus(isMenuFocused: () -> Boolean, content: @Composable () -> Unit) {
    val dpad = LocalDpadNav.current
    val zone = LocalNavZone.current
    val input = LocalInputMode.current
    val requester = remember { FocusRequester() }
    val self = remember { SelfFocus() }
    Box(
        Modifier.fillMaxSize()
            .focusRequester(requester)
            .onFocusChanged {
                self.any = it.hasFocus
                self.direct = it.isFocused
                if (!it.isFocused) self.allowed = false
            }
            .focusProperties { canFocus = self.allowed || self.direct }
            .focusTarget(),
    ) { content() }
    LaunchedEffect(dpad, zone) {
        suspend fun recover() {
            if (dpad.hasFocus || isMenuFocused() || dpad.page !== zone) return
            if (input.isRemote && dpad.top?.focus() == true) return
            if (self.any) return
            self.allowed = true
            runCatching { requester.requestFocus() }
        }
        delay(ARRIVAL_MS)
        recover()
        dpad.wake.collectLatest {
            delay(RECOVERY_MS)
            recover()
        }
    }
}
