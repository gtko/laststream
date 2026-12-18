package app.laststream.ui.screens.detail

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.Strings
import app.laststream.core.model.TitleSummary
import app.laststream.core.model.TrailerVideo
import app.laststream.ui.design.ContentRow
import app.laststream.ui.design.FocusableCard
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsIcon
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsText
import app.laststream.ui.design.PosterCard

/** Logique pure des sections « Bandes-annonces et bonus » et « Saga / Collection ». */
internal object DetailExtrasModel {
    fun youtubeThumbUrl(key: String): String = "https://i.ytimg.com/vi/$key/hqdefault.jpg"

    fun langBadge(lang: String, french: Boolean): String? = when {
        lang.equals("fr", ignoreCase = true) -> "VF"
        lang.equals("en", ignoreCase = true) -> if (french) "VOST" else "EN"
        lang.isNotBlank() -> lang.uppercase()
        else -> null
    }

    fun videoEyebrow(type: String, french: Boolean): String = when (type.lowercase()) {
        "trailer" -> if (french) "Bande-annonce" else "Trailer"
        "teaser" -> "Teaser"
        "clip" -> if (french) "Extrait" else "Clip"
        "featurette" -> "Featurette"
        "behind the scenes" -> if (french) "Coulisses" else "Behind the scenes"
        else -> type.ifBlank { if (french) "Bande-annonce" else "Trailer" }
    }
}

/**
 * Bandes-annonces et bonus (`#f-p-extras`, parité `fiche.ts:290-296`) :
 * cartes horizontales 16:9 avec miniature YouTube, pastille `[VF]`/`[VOST]`, bouton lecture central,
 * sur-titre accentué (`BANDE-ANNONCE`) et titre dessous. Le clic ouvre `TrailerPlayerOverlay`.
 */
@Composable
internal fun TrailersSection(
    trailers: List<TrailerVideo>,
    onOpen: (TrailerVideo) -> Unit,
) {
    if (trailers.isEmpty()) return
    val metrics = Ls.metrics
    val french = Strings.current.code != "en"
    val cardWidth = if (metrics.isMobile) 250.dp else 300.dp
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        SectionTitle(tx("Bandes-annonces et bonus", "Trailers & extras"))
        ContentRow(trailers, key = { it.key }, itemSpacing = 20.dp, grow = 1.03f) { _, video ->
            TrailerCard(video, cardWidth, french) { onOpen(video) }
        }
    }
}

@Composable
private fun TrailerCard(
    video: TrailerVideo,
    width: Dp,
    french: Boolean,
    onClick: () -> Unit,
) {
    val colors = Ls.colors
    val type = Ls.type
    val eyebrow = DetailExtrasModel.videoEyebrow(video.type, french)
    val title = video.name.ifBlank { eyebrow }
    val langBadge = DetailExtrasModel.langBadge(video.lang, french)
    FocusableCard(onClick, Modifier.width(width), grow = 1.03f, contentDescription = "$eyebrow : $title") {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            TrailerThumbnail(video.key, title, langBadge, Modifier.fillMaxWidth().aspectRatio(16f / 9f).cardMedia(12.dp))
            Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                LsText(
                    eyebrow,
                    style = type.eyebrow.copy(fontSize = 11.sp, fontWeight = FontWeight.Bold),
                    color = colors.accent,
                    uppercase = true,
                    maxLines = 1,
                )
                LsText(
                    title,
                    style = type.body15.copy(fontWeight = FontWeight.Bold, lineHeight = 1.3.em),
                    color = colors.text,
                    maxLines = 2,
                )
            }
        }
    }
}

@Composable
private fun TrailerThumbnail(
    youtubeKey: String,
    title: String,
    langBadge: String?,
    modifier: Modifier,
) {
    val colors = Ls.colors
    val type = Ls.type
    Box(modifier) {
        LsImage(DetailExtrasModel.youtubeThumbUrl(youtubeKey), title, Modifier.matchParentSize())
        Box(Modifier.matchParentSize().background(Brush.verticalGradient(0f to Color.Transparent, 1f to colors.bg.copy(alpha = 0.45f))))
        if (langBadge != null) {
            LsText(
                langBadge,
                Modifier
                    .align(Alignment.TopEnd)
                    .padding(8.dp)
                    .clip(RoundedCornerShape(6.dp))
                    .background(colors.bg.copy(alpha = 0.78f))
                    .border(1.dp, colors.ink.copy(alpha = 0.22f), RoundedCornerShape(6.dp))
                    .padding(horizontal = 7.dp, vertical = 2.dp),
                style = type.chip.copy(fontSize = 11.sp, fontWeight = FontWeight.Bold),
                color = colors.text,
                maxLines = 1,
            )
        }
        Box(
            Modifier
                .align(Alignment.Center)
                .size(48.dp)
                .clip(CircleShape)
                .background(colors.bg.copy(alpha = 0.72f))
                .border(1.dp, colors.ink.copy(alpha = 0.32f), CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            LsIcon(LsIcons.Play, tint = colors.text, size = 20.dp)
        }
    }
}

/**
 * Saga / Collection (`#f-p-coll`, parité `ficheSections.ts:70-91`) :
 * affichée dès que la saga contient au moins 2 films, juste au-dessus de « Titres similaires »,
 * en mettant en évidence le film courant.
 */
@Composable
internal fun CollectionSection(
    collectionName: String?,
    items: List<TitleSummary>,
    currentId: String,
    onOpen: (TitleSummary) -> Unit,
) {
    if (items.size < 2) return
    val metrics = Ls.metrics
    val heading = collectionName?.takeIf { it.isNotBlank() } ?: tx("Saga", "Collection")
    val width = if (metrics.isMobile) 140.dp else 200.dp
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        SectionTitle(heading)
        ContentRow(items, key = { it.type.name + it.id }, itemSpacing = 20.dp) { _, item ->
            val isCurrent = item.id == currentId
            PosterCard(
                title = item.title,
                imageUrl = item.posterUrl,
                onClick = { if (!isCurrent) onOpen(item) },
                width = width,
                subtitle = item.year?.toString(),
                showSubtitle = item.year != null,
                badge = if (isCurrent) tx("En cours", "Current") else null,
            )
        }
    }
}
