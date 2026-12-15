package app.laststream.ui.shell

import androidx.compose.runtime.Immutable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.laststream.core.model.HomeRow
import app.laststream.core.model.TitleDetail
import app.laststream.core.model.TitleSummary
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * Données déjà chargées des pages du menu, pour le profil ouvert : revenir d'une fiche sur l'accueil ne relance ni
 * chargement ni squelettes, les cartes sont là tout de suite (et le focus peut y revenir). Remis à zéro au changement de
 * profil (la coque est recréée).
 */
@Stable
class CatalogCache {
    var home by mutableStateOf<List<HomeRow>?>(null)
    var movies by mutableStateOf<List<HomeRow>?>(null)
    var series by mutableStateOf<List<HomeRow>?>(null)
    var trending by mutableStateOf<List<TitleSummary>?>(null)

    /** Détails des titres de la une (genres, durée, âge), chargés à la demande. */
    val heroDetails = mutableStateMapOf<String, TitleDetail>()

    /** Rangées déjà apparues (l'animation d'entrée ne se rejoue pas au retour). */
    val appeared = HashSet<String>()
}

/** Place réservée par la coque autour des pages : barre du haut et barre d'onglets du téléphone. */
@Immutable
data class PageInsets(val top: Dp = 0.dp, val bottom: Dp = 0.dp)

val LocalCatalogCache = staticCompositionLocalOf { CatalogCache() }
val LocalPageInsets = staticCompositionLocalOf { PageInsets() }

/** Actions de la coque ouvertes aux pages (menu du profil). */
@Stable
class ShellActions(val openProfileMenu: () -> Unit)

val LocalShellActions = staticCompositionLocalOf { ShellActions {} }

/**
 * Cycle de vie de l'app, signalé par les points d'entrée : l'activité Android appelle [onResume] au retour au premier
 * plan, la coque relit alors la bibliothèque (« Reprendre », Ma liste) comme le web au retour sur l'onglet.
 */
object AppLifecycle {
    private val _resumes = MutableStateFlow(0)
    val resumes = _resumes.asStateFlow()
    fun onResume() {
        _resumes.value++
    }
}
