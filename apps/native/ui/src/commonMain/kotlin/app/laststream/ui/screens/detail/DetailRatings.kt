package app.laststream.ui.screens.detail

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.RealAppGraph
import app.laststream.core.data.RealRatingsSource
import app.laststream.core.i18n.Strings
import app.laststream.core.model.MediaType
import app.laststream.core.repo.AppGraph
import app.laststream.core.repo.RatingsSource
import app.laststream.core.repo.TitleRatings
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsText
import kotlin.math.roundToInt

/** Source des notes de la fiche ; nulle par défaut (alors déduite du graphe réel), fournie par les tests. */
internal val LocalRatingsSource = staticCompositionLocalOf<RatingsSource?> { null }

/** Graphe réel : notes MDBList sur son client ; mode démo : aucune note. */
internal fun ratingsSourceOf(graph: AppGraph): RatingsSource? = (graph as? RealAppGraph)?.let { RealRatingsSource(it.api) }

/** Une pastille de note : source et valeur déjà formatée. */
internal data class RatingChip(val label: String, val value: String)

private fun oneDecimal(v: Double, french: Boolean): String {
    val tenths = (v * 10).roundToInt()
    return "${tenths / 10}${if (french) "," else "."}${tenths % 10}"
}

/** Pastilles dans l'ordre du web (ui/ratings.ts) : IMDb, Rotten Tomatoes, Metacritic, Letterboxd, TMDB, Trakt ; seulement les notes connues. */
internal fun ratingChips(r: TitleRatings, french: Boolean): List<RatingChip> = buildList {
    r.imdb?.let { add(RatingChip("IMDb", oneDecimal(it, french))) }
    r.rottenTomatoes?.let { add(RatingChip("Rotten Tomatoes", "${it.roundToInt()} %")) }
    r.rottenTomatoesAudience?.let { add(RatingChip(if (french) "RT public" else "RT audience", "${it.roundToInt()} %")) }
    r.metacritic?.let { add(RatingChip("Metacritic", it.roundToInt().toString())) }
    r.letterboxd?.let { add(RatingChip("Letterboxd", oneDecimal(it, french))) }
    r.tmdb?.let { add(RatingChip("TMDB", "${it.roundToInt()} %")) }
    r.trakt?.let { add(RatingChip("Trakt", "${it.roundToInt()} %")) }
}

/** Notes du titre (IMDb de préférence pour la requête), nulles tant qu'elles ne sont pas connues ou si la source échoue. */
@Composable
internal fun rememberRatings(type: MediaType, id: String, imdbId: String?, source: RatingsSource?): TitleRatings? {
    val value by produceState<TitleRatings?>(null, type, id, source) {
        value = source?.let { runCatching { it.ratings(type, imdbId ?: id) }.getOrNull() }
    }
    return value
}

/** Rangée de notes (`.rate`) : rien quand aucune note n'est disponible. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun RatingsRow(ratings: TitleRatings?) {
    val chips = ratings?.let { ratingChips(it, Strings.current.code != "en") }.orEmpty()
    if (chips.isEmpty()) return
    val colors = Ls.colors
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        for (c in chips) {
            Row(
                Modifier.clip(RoundedCornerShape(8.dp)).background(colors.ink.copy(alpha = 0.1f)).padding(horizontal = 10.dp, vertical = 5.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                LsText(c.label, style = Ls.type.cardMeta.copy(fontSize = 12.sp), color = colors.muted, maxLines = 1)
                LsText(c.value, style = Ls.type.cardMeta.copy(fontSize = 13.sp, fontWeight = FontWeight.Bold), color = colors.text, maxLines = 1)
            }
        }
    }
}
