package app.laststream.ui.design

import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.FocusEventModifierNode
import androidx.compose.ui.focus.FocusRequesterModifierNode
import androidx.compose.ui.focus.FocusState
import androidx.compose.ui.focus.requestFocus
import androidx.compose.ui.input.key.KeyEvent
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.KeyInputModifierNode
import androidx.compose.ui.input.key.type
import androidx.compose.ui.node.CompositionLocalConsumerModifierNode
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.node.ModifierNodeElement
import androidx.compose.ui.node.currentValueOf

/**
 * Dernier élément de la page qui a eu le focus (`lastOutside` de tvRail.ts) : → ou Retour dans le rail y rend la main,
 * au lieu de l'élément le plus proche. Chaque élément cliquable du design system ([lsClickable]) s'y inscrit quand il
 * prend le focus ; les entrées du rail ([LocalInRail]) ne comptent pas.
 */
object PageFocus {
    private var last: FocusRequesterModifierNode? = null

    internal fun remember(node: FocusRequesterModifierNode) {
        last = node
    }

    internal fun forget(node: FocusRequesterModifierNode) {
        if (last === node) last = null
    }

    /** Rend le focus au dernier élément de la page encore affiché ; faux s'il n'y en a pas (la page a changé). */
    fun restore(): Boolean {
        val node = last ?: return false
        return node.node.isAttached && runCatching { node.requestFocus() }.getOrDefault(false)
    }
}

/** Vrai sous le rail : ses entrées ne sont pas « l'élément quitté » de la page. */
val LocalInRail = staticCompositionLocalOf { false }

/** Inscrit l'élément dans [PageFocus] quand il prend le focus. Posé par [lsClickable]. */
internal fun Modifier.rememberFocus(): Modifier = this then RememberFocusElement

private object RememberFocusElement : ModifierNodeElement<RememberFocusNode>() {
    override fun create() = RememberFocusNode()
    override fun update(node: RememberFocusNode) = Unit
    override fun hashCode(): Int = "rememberFocus".hashCode()
    override fun equals(other: Any?): Boolean = other === this
}

private class RememberFocusNode : Modifier.Node(), FocusEventModifierNode, FocusRequesterModifierNode, CompositionLocalConsumerModifierNode {
    override fun onFocusEvent(focusState: FocusState) {
        if (focusState.isFocused && !currentValueOf(LocalInRail)) PageFocus.remember(this)
    }

    override fun onDetach() {
        PageFocus.forget(this)
    }
}

/**
 * Filet de page focalisé lui-même (rien dedans n'a le focus) : une flèche entre dans la page, sur son premier élément
 * (`focusFirstOnScreen` du web), au lieu de chercher autour du filet qui couvre tout l'écran. À poser avant le
 * `focusTarget()` du filet.
 */
fun Modifier.enterOnArrow(): Modifier = this then EnterOnArrowElement

private object EnterOnArrowElement : ModifierNodeElement<EnterOnArrowNode>() {
    override fun create() = EnterOnArrowNode()
    override fun update(node: EnterOnArrowNode) = Unit
    override fun hashCode(): Int = "enterOnArrow".hashCode()
    override fun equals(other: Any?): Boolean = other === this
}

private class EnterOnArrowNode : Modifier.Node(), FocusEventModifierNode, KeyInputModifierNode, CompositionLocalConsumerModifierNode {
    private var self = false

    override fun onFocusEvent(focusState: FocusState) {
        self = focusState.isFocused
    }

    override fun onKeyEvent(event: KeyEvent): Boolean =
        self && event.type == KeyEventType.KeyDown && event.dpad() != null && currentValueOf(LocalFocusManager).moveFocus(FocusDirection.Enter)

    override fun onPreKeyEvent(event: KeyEvent): Boolean = false
}
