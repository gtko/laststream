package app.laststream.ui.design

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier

/**
 * Image animée (GIF ou WebP animé) décodée sur l'appareil, recadrée pour remplir [modifier] (`object-fit: cover`), en
 * boucle. Rien n'est dessiné tant que la première image n'est pas prête ; [onReady] est appelé à ce moment-là (fondu du
 * `.ct-gif.is-on` du web). Des octets illisibles ne dessinent rien.
 */
@Composable
expect fun LsAnimatedImage(bytes: ByteArray, modifier: Modifier = Modifier, onReady: () -> Unit = {})
