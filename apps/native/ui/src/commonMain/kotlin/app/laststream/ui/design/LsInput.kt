package app.laststream.ui.design

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.FocusManager
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEvent
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerType
import androidx.compose.ui.input.pointer.pointerInput

/**
 * Mode d'entrée : le dernier moyen utilisé décide de l'apparence (comme `data-input="kbd"` du web, ui/focusRing.ts).
 * - [Remote] : télécommande ou clavier, l'anneau de focus se voit ;
 * - [Pointer] : souris, survol = carte active, pas d'anneau ;
 * - [Touch] : toucher, ni anneau ni survol.
 */
enum class InputMode { Pointer, Touch, Remote }

/** Mode d'entrée courant. Lu seulement là où il sert (anneau, flèches de rangée) : pas de recomposition globale. */
@Stable
class InputModeState(initial: InputMode) {
    var mode: InputMode by mutableStateOf(initial)
        internal set

    val isRemote: Boolean get() = mode == InputMode.Remote
    val isPointer: Boolean get() = mode == InputMode.Pointer
    val isTouch: Boolean get() = mode == InputMode.Touch

    /** Force un mode (tests, galerie). */
    fun force(m: InputMode) {
        mode = m
    }

    companion object {
        /** Mode de départ : télécommande en TV, toucher sur téléphone, souris au bureau. */
        fun initialFor(device: LsDevice): InputMode = when (device) {
            LsDevice.Tv -> InputMode.Remote
            LsDevice.Phone -> InputMode.Touch
            LsDevice.Desktop -> InputMode.Pointer
        }
    }
}

val LocalInputMode = staticCompositionLocalOf { InputModeState(InputMode.Pointer) }

/**
 * Suit le dernier événement (touche, souris, doigt) : à poser une fois à la racine (fait par [LsTheme]). Les événements
 * sont observés en passe initiale et jamais consommés.
 */
fun Modifier.trackInputMode(state: InputModeState): Modifier = this
    .onPreviewKeyEvent { e ->
        if (e.type == KeyEventType.KeyDown && state.mode != InputMode.Remote) state.mode = InputMode.Remote
        false
    }
    .pointerInput(state) {
        awaitPointerEventScope {
            while (true) {
                val event = awaitPointerEvent(PointerEventPass.Initial)
                val type = event.changes.firstOrNull()?.type ?: continue
                val next = when (type) {
                    PointerType.Mouse -> InputMode.Pointer
                    PointerType.Touch, PointerType.Stylus, PointerType.Eraser -> InputMode.Touch
                    else -> continue
                }
                if (state.mode != next) state.mode = next
            }
        }
    }

// ---------- Touches : D-pad, OK, Retour ----------

/** Touche OK de la télécommande, Entrée ou Espace du clavier (hors champ de saisie). */
fun KeyEvent.isConfirm(): Boolean =
    key == Key.DirectionCenter || key == Key.Enter || key == Key.NumPadEnter || key == Key.Spacebar || key == Key.ButtonA

/** Retour : touche Retour d'Android TV, Échap au bureau, bouton B de manette. */
fun KeyEvent.isBack(): Boolean = key == Key.Back || key == Key.Escape || key == Key.ButtonB

/** Retour au clavier hors champ de saisie : [isBack] ou Retour arrière (`Backspace`). */
fun KeyEvent.isBackOrBackspace(): Boolean = isBack() || key == Key.Backspace

/** Touche « Menu » (OK maintenu du web, menu contextuel) : touche Menu de la télécommande, touche contextuelle du clavier. */
fun KeyEvent.isMenu(): Boolean = key == Key.Menu

enum class Dpad { Left, Right, Up, Down }

/** Direction du D-pad ou des flèches du clavier, null sinon. */
fun KeyEvent.dpad(): Dpad? = when (key) {
    Key.DirectionLeft -> Dpad.Left
    Key.DirectionRight -> Dpad.Right
    Key.DirectionUp -> Dpad.Up
    Key.DirectionDown -> Dpad.Down
    else -> null
}

/**
 * Raccourci pour réagir aux touches de la télécommande sur un élément focalisé. Chaque fonction renvoie vrai si elle a
 * consommé la touche (le focus ne bouge alors pas). Appelé à l'appui (KeyDown) seulement.
 */
fun Modifier.onRemoteKeys(
    onBack: (() -> Boolean)? = null,
    onMenu: (() -> Boolean)? = null,
    onConfirm: (() -> Boolean)? = null,
    onDpad: ((Dpad) -> Boolean)? = null,
): Modifier = onKeyEvent { e ->
    if (e.type != KeyEventType.KeyDown) return@onKeyEvent false
    when {
        e.isBack() -> onBack?.invoke() ?: false
        e.isMenu() -> onMenu?.invoke() ?: false
        e.isConfirm() -> onConfirm?.invoke() ?: false
        else -> e.dpad()?.let { onDpad?.invoke(it) } ?: false
    }
}

/**
 * Retour intercepté avant les enfants (dialogue, rail ouvert, clavier à l'écran) : Échap / Retour Android en passe
 * preview, et Retour arrière (`Backspace`) en passe normale pour laisser les champs de texte effacer leurs caractères.
 */
fun Modifier.onBackKey(enabled: Boolean = true, onBack: () -> Unit): Modifier =
    if (!enabled) this else onPreviewKeyEvent { e ->
        if (e.isBack()) {
            if (e.type == KeyEventType.KeyUp) onBack()
            true
        } else false
    }.onKeyEvent { e ->
        if (e.key == Key.Backspace && e.type == KeyEventType.KeyDown) {
            onBack()
            true
        } else false
    }

private const val PAGE_FOCUS_STEPS = 4

/** Déplace le focus plusieurs fois de suite (PagePréc / PageSuiv, CH+ / CH−) ; vrai si au moins un pas a réussi. */
private fun FocusManager.moveFocusSteps(direction: FocusDirection, steps: Int = PAGE_FOCUS_STEPS): Boolean {
    var moved = false
    repeat(steps) {
        if (!moveFocus(direction)) return moved
        moved = true
    }
    return moved
}

/**
 * Navigation spatiale aux flèches (remote/spatial.ts du web) : sur Android TV le D-pad déplace déjà le focus, mais pas
 * les flèches du clavier au bureau. Posé à la racine par [LsTheme] : seulement si personne n'a consommé la touche
 * (un champ de texte garde ses flèches). Gère aussi PagePréc / PageSuiv et CH+ / CH−.
 */
fun Modifier.dpadFocusNavigation(focusManager: FocusManager): Modifier = onKeyEvent { e ->
    if (e.type != KeyEventType.KeyDown) return@onKeyEvent false
    when (e.dpad()) {
        Dpad.Left -> focusManager.moveFocus(FocusDirection.Left)
        Dpad.Right -> focusManager.moveFocus(FocusDirection.Right)
        Dpad.Up -> focusManager.moveFocus(FocusDirection.Up)
        Dpad.Down -> focusManager.moveFocus(FocusDirection.Down)
        null -> when (e.key) {
            Key.PageUp, Key.ChannelUp -> focusManager.moveFocusSteps(FocusDirection.Up)
            Key.PageDown, Key.ChannelDown -> focusManager.moveFocusSteps(FocusDirection.Down)
            else -> false
        }
    }
}
