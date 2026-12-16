package app.laststream.ui.screens.discover

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import app.laststream.core.i18n.ExploreText
import app.laststream.core.model.FollowKind
import app.laststream.core.repo.FollowRepository
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsIcons
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/**
 * Suivi « personne » d'une fiche : état lu au premier affichage (null tant qu'il n'est pas connu ou si la lecture échoue),
 * bascule écrite sur le serveur puis appliquée ; un échec garde l'état et renvoie faux.
 */
internal class PersonFollow(private val repo: FollowRepository, private val id: String, private val name: String) {
    var following by mutableStateOf<Boolean?>(null)
        private set

    suspend fun load() {
        following = try {
            repo.isFollowing(FollowKind.Person, id)
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            null
        }
    }

    suspend fun toggle(): Boolean {
        val next = following?.not() ?: return false
        return try {
            repo.setFollowing(FollowKind.Person, id, name, next)
            following = next
            true
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            false
        }
    }
}

/** Bouton Suivre / Ne plus suivre de la fiche personnalité (suivi `person`, alimente le calendrier des sorties). */
@Composable
internal fun PersonFollowButton(id: String, name: String, follows: FollowRepository, onFailed: (String) -> Unit) {
    val text = ExploreText.current
    val scope = rememberCoroutineScope()
    val state = remember(id, follows) { PersonFollow(follows, id, name) }
    LaunchedEffect(state) { state.load() }
    val on = state.following == true
    LsButton(
        if (on) text.unfollow else text.follow,
        { scope.launch { if (!state.toggle()) onFailed(text.followFailed) } },
        kind = if (on) LsButtonKind.Primary else LsButtonKind.Ghost,
        icon = if (on) LsIcons.BellOn else LsIcons.Bell,
        enabled = state.following != null,
    )
}
