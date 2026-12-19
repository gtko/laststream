package app.laststream.ui.screens.player

import androidx.compose.runtime.Composable

/**
 * Partage d'un extrait enregistré ([app.laststream.player.PlayerEngine.saveClip]) : feuille de partage du système
 * (Android), dossier ouvert dans l'explorateur (bureau), chemin copié dans le presse-papiers. Chaque action rend vrai si
 * le système l'a acceptée.
 */
interface ClipSharer {
    /** Feuille de partage (Android) ; faux là où elle n'existe pas. */
    fun share(path: String, text: String): Boolean
    /** Ouvre le dossier de l'extrait. */
    fun reveal(path: String): Boolean
    /** Copie [text] dans le presse-papiers. */
    fun copy(text: String): Boolean
}

@Composable
internal expect fun rememberClipSharer(): ClipSharer
