package app.laststream.ui.screens.player

import androidx.compose.runtime.Composable

/** Ouvre le sélecteur natif de fichier de sous-titres (Desktop, Android, TV) et transmet le chemin choisi à [onPicked]. */
@Composable
internal expect fun rememberSubtitlePicker(onPicked: (String) -> Unit): () -> Unit

internal fun subtitleFileName(name: String): Boolean =
    name.substringAfterLast('.', "").lowercase() in setOf("srt", "ass", "ssa", "vtt", "sub")
