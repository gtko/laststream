package app.laststream.ui.screens.library

import androidx.compose.runtime.Composable
import androidx.compose.runtime.key

/**
 * Bibliothèque du profil (onglets « À voir plus tard », « Ma liste », « Vus », « Masqués »). Placeholder : affiche l'écran
 * « Ma liste » existant ; les onglets seront rendus par un lot ultérieur. `key(tab)` remet l'écran à zéro à chaque onglet.
 */
@Composable
fun LibraryScreen(tab: LibraryTab) {
    key(tab) { MyListScreen() }
}
