package app.laststream.ui.shell

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.DiscoveryText
import app.laststream.core.i18n.SocialStrings
import app.laststream.core.i18n.SourcesText
import app.laststream.core.i18n.TvStrings
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LogoMark
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsIcon
import app.laststream.ui.design.LsIconButton
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsRings
import app.laststream.ui.design.LsText
import app.laststream.ui.design.Wordmark
import app.laststream.ui.design.lsClickable
import app.laststream.ui.design.rememberLsInteraction
import app.laststream.ui.design.ring
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.Route

/** Profil affiché à droite de la barre. */
internal class TopNavProfile(val name: String, val color: Color, val avatarUrl: String?, val kid: Boolean)

/**
 * Barre du haut du bureau (`.topbar`) : logo (retour à l'accueil), pages du catalogue en toutes lettres, « Explorer ▾ » pour
 * les autres, puis « Ce soir ? », recherche, téléchargements et profil. Elle remplace le rail, réservé à la TV.
 */
@Composable
internal fun DesktopTopNav(current: Route, onNavigate: (Route) -> Unit, profile: TopNavProfile, onProfile: () -> Unit, modifier: Modifier = Modifier) {
    val t = ShellText.current
    val metrics = LocalLsMetrics.current
    Row(
        modifier.fillMaxWidth().height(metrics.topbarHeight).background(LocalLsColors.current.bg.copy(alpha = 0.96f)).padding(horizontal = metrics.gutter),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        HomeLogo(t.s.home) { onNavigate(Route.Home) }
        mainLinks(t, profile.kid).forEach { (route, label) -> NavLink(label, current == route, { onNavigate(route) }) }
        MoreLink(current, profile.kid, onNavigate)
        Spacer(Modifier.weight(1f))
        LsButton(DiscoveryText.current.tonight, { onNavigate(Route.Pick()) }, kind = LsButtonKind.Ghost, icon = LsIcons.Dice, size = LsButtonSize.Small)
        LsIconButton(LsIcons.Search, { onNavigate(Route.Search) }, t.s.search)
        LsIconButton(LsIcons.Download, { onNavigate(Route.Downloads) }, SourcesText.current.downloads)
        ProfileRound(profile.name, profile.color, profile.avatarUrl, onProfile)
    }
}

private fun mainLinks(t: ShellText, kid: Boolean): List<Pair<Route, String>> = listOfNotNull(
    Route.Series to t.s.series,
    Route.Movies to t.s.movies,
    Route.Scenes() to DiscoveryText.current.scenes,
    if (kid) null else Route.Tv to TvStrings.current.tv,
    Route.Ensemble to SocialStrings.current.ensemble,
)

@Composable
private fun HomeLogo(label: String, onClick: () -> Unit) {
    val i = rememberLsInteraction()
    val ring = animateFloatAsState(if (i.state.ringVisible) 1f else 0f, label = "logoRing")
    Row(
        Modifier.ring(LsRings.control(), 10.dp) { ring.value }.lsClickable(i, onClick, label = label).padding(end = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        LogoMark(size = 32.dp)
        Wordmark()
    }
}

/** Lien de la barre : la page courante en `--text`, soulignée d'un trait d'accent. */
@Composable
private fun NavLink(label: String, on: Boolean, onClick: () -> Unit, trailing: (@Composable () -> Unit)? = null) {
    val colors = LocalLsColors.current
    val i = rememberLsInteraction()
    val ring = animateFloatAsState(if (i.state.ringVisible) 1f else 0f, label = "navRing")
    Box(Modifier.height(44.dp).ring(LsRings.control(), 10.dp) { ring.value }.lsClickable(i, onClick, label = label).padding(horizontal = 8.dp), contentAlignment = Alignment.Center) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            LsText(label, style = LocalLsType.current.body15, color = if (on || i.state.hoverVisible) colors.text else colors.muted, maxLines = 1)
            trailing?.invoke()
        }
        if (on) Underline()
    }
}

@Composable
private fun BoxScope.Underline() {
    Box(Modifier.align(Alignment.BottomCenter).padding(bottom = 4.dp).size(18.dp, 2.dp).clip(RoundedCornerShape(50)).background(LocalLsColors.current.accent))
}

@Composable
private fun MoreLink(current: Route, kid: Boolean, onNavigate: (Route) -> Unit) {
    val t = ShellText.current
    var open by remember { mutableStateOf(false) }
    val streaming by LocalAppGraph.current.streaming.enabled.collectAsState()
    val entries = listOfNotNull(
        Route.Documentaires to t.s.documentaries,
        if (streaming && !kid) Route.Streaming to TvStrings.current.streaming else null,
        Route.Library() to t.s.myList,
        Route.Calendar to DiscoveryText.current.calendar,
        Route.Friends to SocialStrings.current.friends,
    )
    Box {
        NavLink(t.explore, entries.any { it.first == current }, { open = true }) {
            LsIcon(LsIcons.Chev, Modifier.graphicsLayer { rotationZ = 90f }, tint = LocalLsColors.current.muted, size = 12.dp)
        }
        if (open) ExploreMenu(current, entries, onDismiss = { open = false }) { open = false; onNavigate(it) }
    }
}
