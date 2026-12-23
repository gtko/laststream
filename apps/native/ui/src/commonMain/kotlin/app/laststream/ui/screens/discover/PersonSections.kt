package app.laststream.ui.screens.discover

import androidx.compose.ui.focus.focusProperties
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.ExploreText
import app.laststream.core.model.HomeRow
import app.laststream.core.model.MediaType
import app.laststream.core.model.PersonPage
import app.laststream.ui.design.ContentRow
import app.laststream.ui.design.FocusableCard
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsRoundButton
import app.laststream.ui.design.LsText
import kotlinx.coroutines.delay

private const val ROW_LIMIT = 20
private const val MIN_FOR_EXTRA_ROWS = 8
private const val MIN_TOP_RATED = 4

/**
 * Rangées de la fiche personne (web : `person.ts`) : populaires, récents, films, séries, mieux notés,
 * réalisation, scénario, production.
 */
fun personRows(p: PersonPage, text: ExploreText): List<HomeRow> {
    val pool = p.filmography.filter { it.title.posterUrl != null }
    val manyCredits = p.filmography.isEmpty() || p.filmography.size >= MIN_FOR_EXTRA_ROWS
    val films = pool.filter { "Acteur" in it.roles && it.title.type == MediaType.Movie }
        .sortedByDescending { it.popularity }.map { it.title }.take(ROW_LIMIT)
    val series = pool.filter { "Acteur" in it.roles && it.title.type == MediaType.Series }
        .sortedByDescending { it.popularity }.map { it.title }.take(ROW_LIMIT)
    val writing = pool.filter { "Scénario" in it.roles }
        .sortedByDescending { it.date }.map { it.title }.take(ROW_LIMIT)
    val production = pool.filter { "Production" in it.roles }
        .sortedByDescending { it.date }.map { it.title }.take(ROW_LIMIT)
    val best = if (p.filmography.isEmpty() || (manyCredits && p.best.size >= MIN_TOP_RATED)) p.best else emptyList()
    val recent = if (manyCredits) p.recent else emptyList()
    return listOf(
        HomeRow("popular", text.mostPopular, p.popular),
        HomeRow("recent", text.mostRecent, recent),
        HomeRow("films", if (text.en) "Movies" else "Films", films),
        HomeRow("series", if (text.en) "Shows" else "Séries", series),
        HomeRow("best", text.bestRated, best),
        HomeRow("directed", text.directing, p.directed),
        HomeRow("writing", if (text.en) "Writing" else "Scénario", writing),
        HomeRow("production", "Production", production),
    ).filter { it.items.isNotEmpty() }
}

/** Rangée horizontale « Photos » (`.pp-photo`), cliquable pour ouvrir la visionneuse plein écran. */
@Composable
internal fun PersonPhotosRow(name: String, photos: List<String>, onOpenPhoto: (Int) -> Unit) {
    if (photos.isEmpty()) return
    val metrics = LocalLsMetrics.current
    val en = ExploreText.current.en
    val width = if (metrics.isMobile) 124.dp else 160.dp
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        SectionTitle("Photos", Modifier.padding(horizontal = metrics.gutter))
        ContentRow(photos, key = { it }, itemSpacing = 14.dp, grow = 1.05f) { idx, url ->
            val desc = if (en) "Enlarge photo ${idx + 1} of $name" else "Agrandir la photo ${idx + 1} de $name"
            FocusableCard({ onOpenPhoto(idx) }, Modifier.width(width), grow = 1.05f, contentDescription = desc) {
                Box(Modifier.fillMaxWidth().aspectRatio(2f / 3f).cardMedia(12.dp)) {
                    LsImage(url, null, Modifier.matchParentSize())
                }
            }
        }
    }
}

/** Visionneuse plein écran d'une photo de la personnalité : fermeture, flèches `<` `>`, compteur et touches clavier. */
@Composable
internal fun PersonPhotoLightbox(
    name: String,
    photos: List<String>,
    index: Int,
    onChange: (Int) -> Unit,
    onDismiss: () -> Unit,
) {
    if (photos.isEmpty()) return
    val safeIndex = index.coerceIn(0, photos.lastIndex)
    val en = ExploreText.current.en
    val prev = { onChange((safeIndex - 1 + photos.size) % photos.size) }
    val next = { onChange((safeIndex + 1) % photos.size) }
    val closeFocus = remember { FocusRequester() }
    LaunchedEffect(Unit) { requestCloseFocus(closeFocus) }
    Box(
        Modifier
            .fillMaxSize()
            .background(Color.Black.copy(alpha = 0.90f))
            .focusProperties { canFocus = false }
            .clickable(remember { MutableInteractionSource() }, indication = null, onClick = onDismiss)
            .onPreviewKeyEvent { handleLightboxKey(it, photos.size > 1, prev, next, onDismiss) }
            .padding(24.dp),
    ) {
        LightboxImageFrame(photos[safeIndex], "$name (${safeIndex + 1}/${photos.size})", Modifier.align(Alignment.Center))
        LsRoundButton(LsIcons.Close, onDismiss, if (en) "Close" else "Fermer", Modifier.align(Alignment.TopEnd), size = 48.dp, focusRequester = closeFocus)
        if (photos.size > 1) LightboxNavControls(safeIndex, photos.size, en, prev, next)
    }
}

private suspend fun requestCloseFocus(focus: FocusRequester) {
    repeat(8) {
        if (runCatching { focus.requestFocus() }.isSuccess) return
        delay(32)
    }
}

private fun handleLightboxKey(
    ev: androidx.compose.ui.input.key.KeyEvent,
    hasMultiple: Boolean,
    onPrev: () -> Unit,
    onNext: () -> Unit,
    onDismiss: () -> Unit,
): Boolean {
    if (ev.type != KeyEventType.KeyDown) return false
    return when (ev.key) {
        Key.Escape, Key.Back -> { onDismiss(); true }
        Key.DirectionLeft -> { if (hasMultiple) onPrev(); true }
        Key.DirectionRight -> { if (hasMultiple) onNext(); true }
        else -> false
    }
}

@Composable
private fun LightboxImageFrame(url: String, description: String, modifier: Modifier) {
    Box(
        modifier
            .fillMaxWidth(0.82f)
            .fillMaxHeight(0.84f)
            .focusProperties { canFocus = false }
            .clickable(remember { MutableInteractionSource() }, indication = null) {},
        contentAlignment = Alignment.Center,
    ) {
        LsImage(url, description, Modifier.fillMaxSize().clip(RoundedCornerShape(12.dp)), contentScale = ContentScale.Fit)
    }
}

@Composable
private fun androidx.compose.foundation.layout.BoxScope.LightboxNavControls(
    index: Int,
    total: Int,
    en: Boolean,
    onPrev: () -> Unit,
    onNext: () -> Unit,
) {
    val colors = LocalLsColors.current
    LsRoundButton(LsIcons.Back, onPrev, if (en) "Previous photo" else "Photo précédente", Modifier.align(Alignment.CenterStart), size = 48.dp)
    LsRoundButton(LsIcons.Chev, onNext, if (en) "Next photo" else "Photo suivante", Modifier.align(Alignment.CenterEnd), size = 48.dp)
    Box(
        Modifier
            .align(Alignment.BottomCenter)
            .clip(RoundedCornerShape(50))
            .background(colors.surface.copy(alpha = 0.8f))
            .padding(horizontal = 14.dp, vertical = 6.dp),
    ) {
        LsText("${index + 1} / $total", style = LocalLsType.current.bodySmall, color = colors.text, maxLines = 1)
    }
}
