package app.laststream.ui.design

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.dp

/** Onglets du téléphone, dans l'ordre du web : Accueil, Rechercher, Bibliothèque, Stats ; le profil est ajouté à droite. */
object TabBarEntries {
    val default: List<RailEntry> = listOf(
        RailEntry("home", "Accueil", LsIcons.Home),
        RailEntry("search", "Rechercher", LsIcons.Search),
        RailEntry("library", "Bibliothèque", LsIcons.List),
        RailEntry("stats", "Stats", LsIcons.Stats),
    )
}

/**
 * Barre d'onglets du téléphone (`.tabbar`, sous 760 px de large) : pilule flottante posée au-dessus de la page, icône et
 * libellé, onglet courant en `--text` avec une pastille claire derrière l'icône, qui s'ouvre en largeur (`m-pill`, 280 ms).
 */
@Composable
fun LsTabBar(
    entries: List<RailEntry>,
    current: String?,
    onSelect: (String) -> Unit,
    modifier: Modifier = Modifier,
    profileName: String? = null,
    profileColor: Color = Color(0xFF2F6F73),
    profileLabel: String = "Profil",
    profileAvatarUrl: String? = null,
) {
    val colors = LocalLsColors.current
    val metrics = LocalLsMetrics.current
    val shape = RoundedCornerShape(metrics.frameRadius)
    Row(
        modifier
            .fillMaxWidth()
            .height(metrics.tabBarHeight)
            .padding(start = metrics.frameInset, end = metrics.frameInset, bottom = 12.dp)
            .clip(shape)
            .background(colors.surface.copy(alpha = 0.97f))
            .border(1.dp, colors.line2, shape),
        horizontalArrangement = Arrangement.SpaceAround,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        entries.forEach { e -> Tab(e.label, e.id == current, { onSelect(e.id) }) { tint -> LsIcon(e.icon, tint = tint, size = 22.dp) } }
        if (profileName != null) {
            Tab(profileLabel, current == "profile", { onSelect("profile") }) {
                LsAvatar(profileName, profileColor, size = 24.dp, round = true, avatarUrl = profileAvatarUrl)
            }
        }
    }
}

@Composable
private fun Tab(label: String, current: Boolean, onClick: () -> Unit, icon: @Composable (Color) -> Unit) {
    val colors = LocalLsColors.current
    val perf = LocalLsPerf.current
    val i = rememberLsInteraction()
    val fg by animateColorAsState(
        if (current || i.state.hoverVisible) colors.text else colors.dim,
        LsMotion.tween(LsDurations.FAST, LsEasing.Standard, reduced = perf.reducedMotion), label = "tabFg",
    )
    val pill by animateFloatAsState(if (current) 1f else 0f, LsMotion.tween(LsDurations.MED, LsEasing.Out, reduced = perf.reducedMotion), label = "tabPill")
    val ring = ringAlpha(i.state.ringVisible)
    Column(
        Modifier
            .widthIn(min = 56.dp)
            .height(52.dp)
            .ring(LsRings.control(), 14.dp) { ring.value }
            .clip(RoundedCornerShape(14.dp))
            .lsClickable(i, onClick, label = label),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterVertically),
    ) {
        Box(contentAlignment = Alignment.Center) {
            Box(
                Modifier.size(56.dp, 30.dp)
                    .graphicsLayer { alpha = pill; scaleX = 0.5f + 0.5f * pill }
                    .clip(RoundedCornerShape(15.dp))
                    .background(colors.ink.copy(alpha = 0.12f)),
            )
            icon(fg)
        }
        LsText(label, style = LocalLsType.current.tabBar, color = fg, maxLines = 1, modifier = Modifier.padding(horizontal = 2.dp))
    }
}
