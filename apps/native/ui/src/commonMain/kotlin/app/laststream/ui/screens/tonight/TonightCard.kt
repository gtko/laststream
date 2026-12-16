package app.laststream.ui.screens.tonight

import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.DiscoveryText
import app.laststream.core.model.MediaType
import app.laststream.core.model.Pick
import app.laststream.core.model.PickDetail
import app.laststream.core.model.PickTitle
import app.laststream.ui.design.LandscapeCard
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsPerf
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsDurations
import app.laststream.ui.design.LsEasing
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsMotion
import app.laststream.ui.design.LsSkeleton
import app.laststream.ui.design.LsText
import app.laststream.ui.screens.browse.formatScore

/** Ligne d'infos du titre proposé : genres, durée, année, note, heure de fin (film) — `metaLine` du web. */
fun tonightMeta(it: PickTitle, d: PickDetail, minuteOfDay: Int, text: DiscoveryText): String {
    val parts = d.genres.toMutableList()
    if (d.minutes > 0) parts += if (it.title.type == MediaType.Series) text.perEpisode(Pick.duration(d.minutes)) else Pick.duration(d.minutes)
    it.title.year?.let { y -> parts += y.toString() }
    it.title.rating?.takeIf { r -> r > 0 }?.let { r -> parts += formatScore(r) + "/10" }
    if (d.minutes > 0 && it.title.type == MediaType.Movie) parts += text.endsAround(Pick.clock(minuteOfDay + d.minutes))
    return parts.joinToString(" · ")
}

/** Actions de l'affiche « Ce soir ? ». */
class TonightActions(val onPlay: () -> Unit, val onNext: () -> Unit, val onFiche: () -> Unit, val onPick: (Int) -> Unit)

/**
 * Affiche plein cadre « Ce soir ? » (`.pk-tn`) : fond du titre, voiles, sur-titre accent, titre, infos, résumé (3 lignes),
 * Lire maintenant / Un autre / Fiche, et à droite les tirages suivants en vignettes. Téléphone : image en tête (16:10),
 * texte dessous. Entrée en fondu (`pk-in`, 500 ms).
 */
@Composable
fun TonightCard(
    it: PickTitle,
    detail: PickDetail,
    n: Int,
    upcoming: List<Pair<Int, PickTitle>>,
    minuteOfDay: Int,
    actions: TonightActions,
    nextFocus: FocusRequester,
) {
    val metrics = LocalLsMetrics.current
    val colors = LocalLsColors.current
    val reduced = LocalLsPerf.current.reducedMotion
    val k = remember(it.key) { Animatable(if (reduced) 1f else 0f) }
    LaunchedEffect(it.key) { k.animateTo(1f, LsMotion.tween(LsDurations.SLOW + 80, LsEasing.Standard)) }
    val bg = colors.bg
    if (metrics.isMobile) {
        Column(Modifier.fillMaxWidth().background(bg)) {
            Box(Modifier.fillMaxWidth().aspectRatio(16f / 10f)) {
                LsImage(it.title.backdropUrl ?: it.title.posterUrl, null, Modifier.matchParentSize().graphicsLayer { alpha = k.value })
                Box(Modifier.matchParentSize().background(Brush.verticalGradient(0.6f to bg.copy(alpha = 0f), 1f to bg)))
            }
            Column(Modifier.padding(horizontal = metrics.gutter).offset(y = (-40).dp).graphicsLayer { alpha = k.value }) {
                TonightBody(it, detail, n, minuteOfDay, actions, nextFocus)
                NextDraws(upcoming, actions.onPick, Modifier.padding(top = 20.dp))
            }
        }
        return
    }
    Box(Modifier.fillMaxWidth().heightIn(min = 520.dp).background(colors.surface)) {
        LsImage(it.title.backdropUrl ?: it.title.posterUrl, null, Modifier.matchParentSize().graphicsLayer { alpha = k.value }, alignment = Alignment.TopCenter)
        Box(Modifier.matchParentSize().background(Brush.horizontalGradient(0f to bg.copy(alpha = 0.92f), 0.42f to bg.copy(alpha = 0.55f), 0.72f to bg.copy(alpha = 0f))))
        Box(Modifier.matchParentSize().background(Brush.verticalGradient(0.55f to bg.copy(alpha = 0f), 0.8f to bg.copy(alpha = 0.6f), 1f to bg)))
        Row(
            Modifier.align(Alignment.BottomStart).fillMaxWidth().padding(start = metrics.gutter, end = metrics.gutter, top = 110.dp, bottom = 36.dp),
            verticalAlignment = Alignment.Bottom,
            horizontalArrangement = Arrangement.spacedBy(40.dp),
        ) {
            Column(Modifier.weight(1f).widthIn(max = 680.dp).graphicsLayer { alpha = k.value }) {
                TonightBody(it, detail, n, minuteOfDay, actions, nextFocus)
            }
            NextDraws(upcoming, actions.onPick, alignEnd = true)
        }
    }
}

@Composable
private fun TonightBody(it: PickTitle, detail: PickDetail, n: Int, minuteOfDay: Int, actions: TonightActions, nextFocus: FocusRequester) {
    val text = DiscoveryText.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val metrics = LocalLsMetrics.current
    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
        LsText(
            text.tonight + " · " + text.proposal(n, ai = false),
            style = type.eyebrow.copy(fontSize = 13.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 0.1.em), color = colors.accent, uppercase = true,
        )
        LsText(it.title.title, style = type.heroTitle.copy(fontSize = if (metrics.isMobile) 34.sp else 56.sp, lineHeight = 1.02.em, letterSpacing = (-0.02).em), maxLines = 3)
        LsText(tonightMeta(it, detail, minuteOfDay, text), style = type.meta.copy(fontSize = 16.sp, fontWeight = FontWeight.SemiBold), color = colors.soft, maxLines = 2)
        it.title.overview?.takeIf { o -> o.isNotBlank() }?.let { o ->
            LsText(o, Modifier.widthIn(max = 620.dp), style = type.heroDesc.copy(fontSize = 17.sp, lineHeight = 1.5.em), color = colors.muted, maxLines = 3)
        }
        Row(Modifier.padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            LsButton(text.playNow, actions.onPlay)
            LsButton(text.another, actions.onNext, kind = LsButtonKind.Ghost, focusRequester = nextFocus)
            LsButton(text.fiche, actions.onFiche, kind = LsButtonKind.Ghost)
        }
    }
}

/** Vignettes des tirages suivants (`.pk-tn-next`) : un clic (ou OK) les affiche en grand. */
@Composable
private fun NextDraws(list: List<Pair<Int, PickTitle>>, onPick: (Int) -> Unit, modifier: Modifier = Modifier, alignEnd: Boolean = false) {
    if (list.isEmpty()) return
    val colors = LocalLsColors.current
    Column(modifier, horizontalAlignment = if (alignEnd) Alignment.End else Alignment.Start, verticalArrangement = Arrangement.spacedBy(10.dp)) {
        LsText(DiscoveryText.current.nextDraws, style = LocalLsType.current.cardMeta.copy(fontWeight = FontWeight.Bold), color = colors.muted)
        Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            list.forEach { (at, t) -> LandscapeCard(t.title.title, t.title.backdropUrl ?: t.title.posterUrl, { onPick(at) }, width = 180.dp, overlay = t.title.year?.toString()) }
        }
    }
}

/** Squelette de l'affiche pendant le tirage (`.pk-tn-sk`). */
@Composable
fun TonightSkeleton() {
    val metrics = LocalLsMetrics.current
    LsSkeleton(Modifier.fillMaxWidth().then(if (metrics.isMobile) Modifier.aspectRatio(16f / 10f) else Modifier.heightIn(min = 520.dp).aspectRatio(2.4f)), radius = 0.dp)
}
