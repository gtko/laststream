package app.laststream.ui.shell

import app.laststream.ui.design.PopupNav
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Popup
import androidx.compose.ui.window.PopupProperties
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LogoMark
import app.laststream.ui.design.LsAvatar
import app.laststream.ui.design.LsIcon
import app.laststream.ui.design.LsIconButton
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsRings
import app.laststream.ui.design.LsText
import app.laststream.ui.design.lsClickable
import app.laststream.ui.design.rememberLsInteraction
import app.laststream.ui.design.ring
import app.laststream.ui.nav.Route

/**
 * Barre du haut du téléphone et de la tablette (`.topbar` mobile) : logo, menu « Explorer ▾ » (pages du catalogue),
 * recherche et profil à droite. Posée par-dessus la page, sur le fond de l'app.
 */
@Composable
fun MobileTopBar(
    current: Route,
    onNavigate: (Route) -> Unit,
    profileName: String,
    profileColor: Color,
    onProfile: () -> Unit,
    modifier: Modifier = Modifier,
    profileAvatarUrl: String? = null,
) {
    val t = ShellText.current
    val colors = LocalLsColors.current
    val metrics = LocalLsMetrics.current
    var menu by remember { mutableStateOf(false) }
    Row(
        modifier.fillMaxWidth().height(metrics.topbarHeight).background(colors.bg.copy(alpha = 0.96f)).padding(horizontal = metrics.gutter),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        LogoMark(size = 32.dp)
        Box {
            val i = rememberLsInteraction()
            val ring = animateFloatAsState(if (i.state.ringVisible) 1f else 0f, label = "exploreRing")
            Row(
                Modifier.ring(LsRings.control(), 10.dp) { ring.value }.clip(RoundedCornerShape(10.dp))
                    .lsClickable(i, { menu = true }, label = t.explore).padding(horizontal = 6.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                LsText(t.explore, style = LocalLsType.current.body15.copy(fontSize = 17.sp, fontWeight = FontWeight.Medium), color = colors.text, maxLines = 1)
                LsIcon(LsIcons.Chev, Modifier.graphicsLayer { rotationZ = 90f }, tint = colors.text, size = 14.dp)
            }
            if (menu) ExploreMenu(current, onDismiss = { menu = false }) { menu = false; onNavigate(it) }
        }
        Spacer(Modifier.weight(1f))
        LsIconButton(LsIcons.Search, { onNavigate(Route.Search) }, t.s.search)
        ProfileSquare(profileName, profileColor, profileAvatarUrl, onProfile)
    }
}

/** Avatar carré de la barre du haut (`.avatar`, 44 dp, arrondi 12). */
@Composable
private fun ProfileSquare(name: String, color: Color, avatarUrl: String?, onClick: () -> Unit) {
    val i = rememberLsInteraction()
    val ring = animateFloatAsState(if (i.state.ringVisible) 1f else 0f, label = "avatarRing")
    Box(
        Modifier.size(44.dp).ring(LsRings.control(), 12.dp) { ring.value }
            .lsClickable(i, onClick, label = ShellText.current.s.profile),
        contentAlignment = Alignment.Center,
    ) {
        LsAvatar(name, color, size = 44.dp, cornerRadius = 12.dp, avatarUrl = avatarUrl)
    }
}

/** Pages du menu « Explorer » : catalogue, Ce soir, Scènes, TV, Streaming (flag « youtube-twitch »), Ma liste, Calendrier. */
@Composable
private fun exploreEntries(t: ShellText): List<Pair<Route, String>> {
    val streaming by app.laststream.ui.nav.LocalAppGraph.current.streaming.enabled.collectAsState()
    val tv = app.laststream.core.i18n.TvStrings.current
    val d = app.laststream.core.i18n.DiscoveryText.current
    return listOfNotNull(
        Route.Home to t.s.home, Route.Pick() to d.tonight, Route.Movies to t.s.movies, Route.Series to t.s.series,
        Route.Scenes() to d.scenes, Route.Tv to tv.tv, if (streaming) Route.Streaming to tv.streaming else null,
        Route.Library() to t.s.myList, Route.Calendar to d.calendar,
    )
}

/** Menu « Explorer » (`.nav-pop`) : pages du catalogue, la courante soulignée d'accent. */
@Composable
private fun ExploreMenu(current: Route, onDismiss: () -> Unit, onPick: (Route) -> Unit) {
    val t = ShellText.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val shape = RoundedCornerShape(14.dp)
    Popup(offset = IntOffset(0, 120), onDismissRequest = onDismiss, properties = PopupProperties(focusable = true)) {
        PopupNav {
            Column(
                Modifier.widthIn(min = 200.dp).clip(shape).background(colors.surface).border(1.dp, colors.line2, shape).padding(6.dp),
            ) {
                exploreEntries(t).forEach { (r, label) ->
                    val i = rememberLsInteraction()
                    val on = r == current || (r is Route.Library && current is Route.Library)
                    Row(
                        Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp))
                            .background(if (i.state.hoverVisible || i.state.ringVisible) colors.surface2 else Color.Transparent)
                            .lsClickable(i, { onPick(r) }, label = label)
                            .padding(horizontal = 14.dp, vertical = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Box(Modifier.width(3.dp).height(18.dp).background(if (on) colors.accent else Color.Transparent))
                        LsText(label, style = type.pill, color = if (on) colors.text else colors.muted, maxLines = 1)
                    }
                }
            }
        }
    }
}
