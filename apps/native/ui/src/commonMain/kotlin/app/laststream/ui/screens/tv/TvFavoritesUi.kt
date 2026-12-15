package app.laststream.ui.screens.tv

import androidx.compose.animation.animateColorAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.TvStrings
import app.laststream.core.model.TvFavorites
import app.laststream.core.model.TvShow
import app.laststream.core.model.TvShowMatch
import app.laststream.ui.design.ContentRow
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsIcon
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsRings
import app.laststream.ui.design.lsClickable
import app.laststream.ui.design.rememberLsInteraction
import app.laststream.ui.design.ring
import app.laststream.ui.nav.Navigator

/** Jaune de l'étoile d'un favori (`.epg-fav[aria-pressed="true"]` : #F5C518). */
internal val FavYellow = Color(0xFFF5C518)

/** État de l'étoile d'une ligne du guide. */
internal class GuideFav(val on: Boolean, val toggle: () -> Unit)

/** Étoile des favoris d'une ligne du guide (`.epg-fav`) : 36 dp, ronde, grise, jaune une fois la chaîne en favori. */
@Composable
internal fun FavStar(name: String, fav: GuideFav, modifier: Modifier = Modifier) {
    val colors = LocalLsColors.current
    val t = TvStrings.current
    val i = rememberLsInteraction()
    val tint by animateColorAsState(
        when {
            fav.on -> FavYellow
            i.state.hoverVisible -> colors.textHi
            else -> colors.dim
        },
        label = "favStar",
    )
    val label = fill(if (fav.on) t.removeFav else t.addFav, "name" to name)
    Box(
        modifier.padding(end = 4.dp).size(36.dp)
            .ring(LsRings.control(), 18.dp) { if (i.state.ringVisible) 1f else 0f }
            .clip(CircleShape)
            .background(colors.ink.copy(alpha = if (i.state.hoverVisible) 0.08f else 0f))
            .lsClickable(i, fav.toggle, label = label),
        contentAlignment = Alignment.Center,
    ) {
        LsIcon(if (fav.on) LsIcons.StarOn else LsIcons.Star, tint = tint, size = 18.dp, contentDescription = label)
    }
}

/**
 * Rangée « Tes chaînes favorites » de l'accueil TV (tvHub.ts `fillExtras`) : le programme en cours (à défaut le suivant,
 * s'il commence dans les 3 h) de chaque favori, des plus récents aux plus anciens ; « Gérer » ouvre le guide sur les favoris.
 */
@Composable
internal fun FavoritesRow(hub: TvHubState, now: Long, known: List<TvShow>, nav: Navigator, onManage: () -> Unit) {
    val t = TvStrings.current
    val channels = TvFavorites.rowChannels(hub.favorites, hub.guide?.channels.orEmpty())
    LaunchedEffect(channels.map { it.id }) { hub.ensurePrograms(channels, now) }
    val airings = TvFavorites.airings(channels, hub.programs, now)
    if (airings.isEmpty()) return
    val zap = airings.map { it.channel }
    ContentRow(
        airings, title = t.yourFavorites, key = { it.channel.id },
        titleTrailing = { LsButton(t.manage, onManage, kind = LsButtonKind.Ghost, size = LsButtonSize.Small) },
    ) { _, a ->
        val show = TvShowMatch.matchKnown(a.program.title, known)
        ProgramCard(
            a.channel, a.program, a.program.category, now,
            onClick = { if (show != null && a.program.start > now) nav.openShow(show) else nav.watch(a.channel, zap) },
            width = LocalLsMetrics.current.landWidth,
        )
    }
}
