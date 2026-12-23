package app.laststream.ui.screens.player

import androidx.compose.ui.input.key.Key

/** Action d'une touche du clavier (apps/web/src/player/keys.ts). */
sealed interface KeyAction {
    data object TogglePlay : KeyAction
    data class Seek(val by: Double) : KeyAction
    data class Volume(val by: Int) : KeyAction
    data object Fullscreen : KeyAction
    data object Mute : KeyAction
    data object Skip : KeyAction
    data object Dialog : KeyAction
    data class Open(val panel: PlayerPanel) : KeyAction
    data object Next : KeyAction
    data class Chapter(val dir: Int) : KeyAction
    data object Clip : KeyAction
}

/**
 * Raccourcis clavier du lecteur, comme le web : Espace / K lecture-pause, ←/→ ±10 s (Maj : ±30 s), ↑/↓ volume, F plein
 * écran, M muet, S passer l'intro, C sous-titres, A audio, E épisodes, D dialogues, N épisode suivant, PageSuiv / PagePréc
 * scène suivante / précédente (CH+ / CH− des télécommandes), I « qui est à l'écran », X extrait de 15 s. Pur, testé.
 */
object PlayerKeys {
    const val SEEK = 10.0
    const val VOLUME = 5

    private val panels = mapOf(
        Key.C to PlayerPanel.Tracks, Key.A to PlayerPanel.Tracks, Key.E to PlayerPanel.Episodes, Key.I to PlayerPanel.Who,
    )

    private val simple: Map<Key, KeyAction> = mapOf(
        Key.Spacebar to KeyAction.TogglePlay, Key.K to KeyAction.TogglePlay,
        Key.DirectionUp to KeyAction.Volume(VOLUME), Key.DirectionDown to KeyAction.Volume(-VOLUME),
        Key.F to KeyAction.Fullscreen, Key.M to KeyAction.Mute, Key.S to KeyAction.Skip, Key.D to KeyAction.Dialog,
        Key.N to KeyAction.Next, Key.MediaNext to KeyAction.Next, Key.X to KeyAction.Clip,
        Key.PageDown to KeyAction.Chapter(1), Key.ChannelDown to KeyAction.Chapter(1),
        Key.PageUp to KeyAction.Chapter(-1), Key.ChannelUp to KeyAction.Chapter(-1),
    )

    /** Action d'une touche (sans Ctrl / Alt / Méta), null si le lecteur ne s'en sert pas. */
    fun action(key: Key, shift: Boolean = false): KeyAction? = when (key) {
        Key.DirectionLeft -> KeyAction.Seek(-SEEK * if (shift) 3 else 1)
        Key.DirectionRight -> KeyAction.Seek(SEEK * if (shift) 3 else 1)
        else -> simple[key] ?: panels[key]?.let { KeyAction.Open(it) }
    }

    /** Touches utiles aussi à la télécommande (TV, téléphone, mode TV sur PC) : scènes par CH+ / CH− / PagePréc / PageSuiv, épisode suivant. */
    fun remoteAction(key: Key): KeyAction? = when (key) {
        Key.ChannelDown, Key.ChannelUp, Key.PageDown, Key.PageUp, Key.MediaNext -> simple[key]
        else -> null
    }
}
