package app.laststream.desktop

import app.laststream.core.model.PhoneKey
import app.laststream.ui.shell.KeyPresser
import java.awt.Component
import java.awt.Container
import java.awt.event.KeyEvent

/**
 * Touches demandées par un téléphone, remises à la zone de dessin de Compose. Sans passer par la file d'AWT, qui les
 * jetterait dès que la fenêtre n'est plus au premier plan : on pilote justement l'ordinateur depuis le canapé.
 */
internal class WindowKeyPresser(private val window: Container) : KeyPresser {
    override fun press(key: PhoneKey) {
        val target = listening(window) ?: return
        val code = when (key) {
            PhoneKey.Up -> KeyEvent.VK_UP
            PhoneKey.Down -> KeyEvent.VK_DOWN
            PhoneKey.Left -> KeyEvent.VK_LEFT
            PhoneKey.Right -> KeyEvent.VK_RIGHT
            PhoneKey.Ok -> KeyEvent.VK_ENTER
            PhoneKey.Back -> KeyEvent.VK_ESCAPE
        }
        for (listener in target.keyListeners) listener.keyPressed(event(target, KeyEvent.KEY_PRESSED, code))
        for (listener in target.keyListeners) listener.keyReleased(event(target, KeyEvent.KEY_RELEASED, code))
    }

    private fun event(target: Component, id: Int, code: Int) =
        KeyEvent(target, id, System.currentTimeMillis(), 0, code, KeyEvent.CHAR_UNDEFINED, KeyEvent.KEY_LOCATION_STANDARD)

    /** Composant qui écoute le clavier, au plus profond de la fenêtre. */
    private fun listening(root: Component): Component? {
        if (root is Container) for (child in root.components) listening(child)?.let { return it }
        return root.takeIf { it.keyListeners.isNotEmpty() }
    }
}
