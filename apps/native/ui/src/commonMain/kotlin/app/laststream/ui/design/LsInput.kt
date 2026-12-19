package app.laststream.ui.design

import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.remember
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.FocusManager
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEvent
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isAltPressed
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.isShiftPressed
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

/** Touche OK de la télécommande, Entrée du clavier. */
fun KeyEvent.isConfirm(): Boolean = key == Key.DirectionCenter || key == Key.Enter || key == Key.NumPadEnter || key == Key.ButtonA

/**
 * Retour : touche Retour d'Android TV, Échap ou Retour arrière au bureau, bouton B de manette (BACK_KEYS du web,
 * tvPlayerRemote.ts). Retour arrière reste au texte quand un champ de saisie a le focus ([TextEditing]).
 */
fun KeyEvent.isBack(): Boolean =
    key == Key.Back || key == Key.Escape || key == Key.ButtonB || (key == Key.Backspace && !TextEditing.active)

/** Ctrl+Alt+T : bascule l'interface TV sur un ordinateur (device.ts `onToggleKey` du web). */
fun KeyEvent.isTvToggle(): Boolean =
    type == KeyEventType.KeyDown && key == Key.T && isCtrlPressed && isAltPressed && !isMetaPressed && !isShiftPressed

/**
 * Champs de saisie qui ont le focus : tant qu'il y en a un, Retour arrière efface du texte au lieu de revenir en
 * arrière (le web ignore Backspace dans `input, textarea`). Posé sur chaque champ par [editsText].
 */
object TextEditing {
    private val focused = mutableSetOf<Any>()

    /** Un champ de saisie a le focus. */
    val active: Boolean get() = focused.isNotEmpty()

    /** Note le focus d'un champ ([owner] : clé propre au champ). */
    fun update(owner: Any, hasFocus: Boolean) {
        if (hasFocus) focused.add(owner) else focused.remove(owner)
    }
}

/** Marque un champ de saisie : Retour arrière y efface du texte (voir [TextEditing]). */
fun Modifier.editsText(): Modifier = composed {
    val owner = remember { Any() }
    DisposableEffect(owner) { onDispose { TextEditing.update(owner, false) } }
    onFocusChanged { TextEditing.update(owner, it.isFocused) }
}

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

/** Retour intercepté avant les enfants (dialogue, rail ouvert, clavier à l'écran) : vrai si consommé. */
fun Modifier.onBackKey(enabled: Boolean = true, onBack: () -> Unit): Modifier =
    if (!enabled) this else onPreviewKeyEvent { e ->
        if (e.isBack()) {
            if (e.type == KeyEventType.KeyUp) onBack()
            true
        } else false
    }

/**
 * Navigation spatiale aux flèches (remote/spatial.ts du web) : sur Android TV le D-pad déplace déjà le focus, mais pas
 * les flèches du clavier au bureau. Posé à la racine par [LsTheme] : seulement si personne n'a consommé la touche
 * (un champ de texte garde ses flèches). Racine seule focalisée ([rootFocused], focus perdu) : la flèche entre dans la
 * page, sur son premier élément (`focusFirstOnScreen` du web).
 */
fun Modifier.dpadFocusNavigation(focusManager: FocusManager, rootFocused: () -> Boolean = { false }): Modifier = onKeyEvent { e ->
    if (e.type != KeyEventType.KeyDown) return@onKeyEvent false
    val dir = when (e.dpad()) {
        Dpad.Left -> FocusDirection.Left
        Dpad.Right -> FocusDirection.Right
        Dpad.Up -> FocusDirection.Up
        Dpad.Down -> FocusDirection.Down
        null -> return@onKeyEvent false
    }
    if (rootFocused()) focusManager.moveFocus(FocusDirection.Enter) || focusManager.moveFocus(dir) else focusManager.moveFocus(dir)
}
