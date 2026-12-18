package app.laststream.ui.screens.social

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import app.laststream.core.model.FRIENDS_ROW_MAX
import app.laststream.core.model.friendsOrder
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.shell.FocusMemory

/**
 * Rangée d'amis de l'accueil (homeSocialRows.ts) : la même que « Tes amis » de la page Ensemble, sous « Reprendre la
 * lecture ». Rien sans ami (l'accueil reste celui d'origine).
 */
@Composable
fun HomeFriendsRow(memory: FocusMemory, modifier: Modifier = Modifier) {
    val graph = LocalAppGraph.current
    val nav = LocalNavigator.current
    val snapshot by graph.social.friends.collectAsState()
    LaunchedEffect(Unit) { runCatching { graph.social.refresh() } }
    val friends = friendsOrder(snapshot)
    if (friends.isEmpty()) return
    FriendsRow(
        friends.take(FRIENDS_ROW_MAX), memory, modifier = modifier,
        onFriend = { nav.go(Route.FriendProfile(it.pid)) }, onAdd = { nav.go(Route.Friends) }, onAll = { nav.go(Route.Ensemble) },
    )
}

/** Bandeau compact de présence sociale en direct pour l'accueil (réutilise [SocialLiveStrip]). */
@Composable
fun HomeSocialLiveStrip(modifier: Modifier = Modifier) {
    val graph = LocalAppGraph.current
    val nav = LocalNavigator.current
    val snapshot by graph.social.friends.collectAsState()
    LaunchedEffect(Unit) { runCatching { graph.social.refresh() } }
    if (snapshot.circle.isEmpty()) return
    SocialLiveStrip(
        snapshot = snapshot,
        onFriend = { nav.go(Route.FriendProfile(it.pid)) },
        onAddFriend = { nav.go(Route.Friends) },
        onOpenWall = { nav.go(Route.FriendsWall) },
        modifier = modifier,
    )
}
