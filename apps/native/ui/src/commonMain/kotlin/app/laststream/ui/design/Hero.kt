package app.laststream.ui.design

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.expandHorizontally
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkHorizontally
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.BiasAlignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp

/** Une diapositive de la une (`.hero-slide`). Les textes viennent de l'écran, déjà traduits. */
@Immutable
data class HeroSlide(
    val key: String,
    val title: String,
    val eyebrow: String? = null,
    /** Année, genres, durée… (`.meta`), affichés dans l'ordre. */
    val meta: List<String> = emptyList(),
    /** Âge conseillé (« -12 »), en gras après les métadonnées. */
    val cert: String? = null,
    /** Note d'ensemble sur 10 (« 7,6 ») et son appréciation (« Très bien »). */
    val score: String? = null,
    val scoreValue: Double? = null,
    val scoreLabel: String? = null,
    val scoreSubLabel: String? = null,
    val description: String? = null,
    val backdropUrl: String? = null,
    val logoUrl: String? = null,
    val backdropPainter: Painter? = null,
    val logoPainter: Painter? = null,
)

/** Voiles posés dans le cadre : le bas pour le titre, la droite pour les informations (`.s-a .scrim`). */
@Composable
private fun WideScrim(modifier: Modifier) {
    val bg = LocalLsColors.current.bg
    Box(modifier.background(Brush.verticalGradient(0.3f to bg.copy(alpha = 0f), 0.62f to bg.copy(alpha = 0.46f), 1f to bg.copy(alpha = 0.9f))))
    Box(modifier.background(Brush.horizontalGradient(0.45f to bg.copy(alpha = 0f), 1f to bg.copy(alpha = 0.6f))))
}

/** Hauteur de la une, barre du haut et marges comprises (partagée avec le squelette de chargement). */
@Composable
fun heroHeight(): Dp {
    val metrics = LocalLsMetrics.current
    val screen = LocalLsScreen.current
    val vw = screen?.width ?: 1280.dp
    if (metrics.isMobile) return metrics.topbarHeight + (vw - metrics.frameInset * 2) * MOBILE_RATIO
    val base = maxOf(vw * 0.5625f, if (metrics.layout == LsLayout.Tablet) 520.dp else 600.dp)
    // Bureau : bornée à 86 % de la fenêtre pour laisser voir la rangée du dessous.
    return if (metrics.isTv || screen == null) base else minOf(base, maxOf(screen.height * 0.86f, 560.dp))
}

/** Téléphone : le cadre est plus haut que large, comme une affiche (hauteur / largeur). */
private const val MOBILE_RATIO = 1.3f

/**
 * La une de l'accueil (`.hero`, « Plein cadre ») : l'image dans un grand cadre arrondi détaché des bords.
 * - large (bureau, TV) : titre géant en bas à gauche, informations et boutons en bas à droite ;
 * - tablette : une seule colonne en bas à gauche ;
 * - téléphone : cadre en hauteur, texte compact par-dessus le bas de l'image, boutons sur toute la largeur.
 * Changement de diapositive : fondu de 900 ms. [quiet] (bande-annonce en cours) : les textes s'estompent en 600 ms, le
 * titre se réduit à 72 %, seuls le titre et Lecture restent.
 */
@Composable
fun Hero(
    slide: HeroSlide,
    modifier: Modifier = Modifier,
    quiet: Boolean = false,
    dots: (@Composable () -> Unit)? = null,
    backgroundOverlay: (@Composable BoxScope.() -> Unit)? = null,
    soundControl: (@Composable () -> Unit)? = null,
    actions: @Composable RowScope.() -> Unit,
) {
    val metrics = LocalLsMetrics.current
    val reduced = LocalLsPerf.current.reducedMotion
    val top = if (metrics.isTv) metrics.frameInset else metrics.topbarHeight
    Box(
        modifier.fillMaxWidth().height(heroHeight())
            .padding(start = if (metrics.isTv) 0.dp else metrics.frameInset, end = metrics.frameInset, top = top)
            .clip(RoundedCornerShape(metrics.frameRadius)),
    ) {
        Crossfade(slide, label = "heroSlide", animationSpec = LsMotion.tween<Float>(LsDurations.HERO_SLIDE, LsEasing.Ease, reduced = reduced)) { s ->
            if (metrics.isMobile) MobileSlide(s, backgroundOverlay, actions) else WideSlide(s, quiet, backgroundOverlay, actions)
        }
        if (soundControl != null) Box(Modifier.align(Alignment.TopEnd).padding(if (metrics.isMobile) 14.dp else 24.dp)) { soundControl() }
        if (dots != null && !metrics.isMobile) {
            val a by animateFloatAsState(if (quiet) 0f else 1f, LsMotion.tween(LsDurations.HERO_QUIET, LsEasing.Ease, reduced = reduced), label = "dots")
            Box(Modifier.align(Alignment.BottomCenter).padding(bottom = 10.dp).graphicsLayer { alpha = a }) { dots() }
        }
    }
}

@Composable
private fun WideSlide(
    s: HeroSlide,
    quiet: Boolean,
    backgroundOverlay: (@Composable BoxScope.() -> Unit)?,
    actions: @Composable RowScope.() -> Unit,
) {
    val metrics = LocalLsMetrics.current
    val side = metrics.gutter - metrics.frameInset
    Box(Modifier.fillMaxSize().background(LocalLsColors.current.surface2)) {
        LsImage(s.backdropUrl, null, Modifier.fillMaxSize(), painter = s.backdropPainter, alignment = BiasAlignment(0f, -0.5f))
        backgroundOverlay?.invoke(this)
        WideScrim(Modifier.matchParentSize())
        val place = Modifier.align(Alignment.BottomStart).padding(start = side, end = side, bottom = metrics.heroBottomPadding)
        if (metrics.layout == LsLayout.Tablet) {
            Column(place.widthIn(max = 600.dp)) { HeroContent(s, quiet, actions) }
        } else {
            Row(place.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(48.dp), verticalAlignment = Alignment.Bottom) {
                Box(Modifier.weight(1f)) { HeroTitle(s, quiet) }
                Column(Modifier.width(if (metrics.isTv) 470.dp else 410.dp)) {
                    HeroEyebrow(s, quiet)
                    HeroDetails(s, quiet)
                    HeroActions(quiet, actions)
                }
            }
        }
    }
}

@Composable
private fun MobileSlide(
    s: HeroSlide,
    backgroundOverlay: (@Composable BoxScope.() -> Unit)?,
    actions: @Composable RowScope.() -> Unit,
) {
    val bg = LocalLsColors.current.bg
    Box(Modifier.fillMaxSize().background(LocalLsColors.current.surface2)) {
        LsImage(s.backdropUrl, null, Modifier.fillMaxSize(), painter = s.backdropPainter, alignment = BiasAlignment(0f, -0.5f))
        if (backgroundOverlay != null) Box(Modifier.fillMaxWidth().aspectRatio(16f / 9f)) { backgroundOverlay() }
        Box(Modifier.matchParentSize().background(Brush.verticalGradient(0.3f to bg.copy(alpha = 0f), 0.62f to bg.copy(alpha = 0.7f), 1f to bg.copy(alpha = 0.95f))))
        Column(Modifier.align(Alignment.BottomStart).padding(16.dp)) { HeroContent(s, quiet = false, actions) }
    }
}

/** Une seule colonne : sur-titre, titre, informations, boutons (téléphone et tablette). */
@Composable
private fun ColumnScope.HeroContent(s: HeroSlide, quiet: Boolean, actions: @Composable RowScope.() -> Unit) {
    HeroEyebrow(s, quiet)
    HeroTitle(s, quiet)
    HeroDetails(s, quiet)
    HeroActions(quiet, actions)
}

@Composable
private fun quietFade() = LsMotion.tween<Float>(LsDurations.HERO_QUIET, LsEasing.Ease, reduced = LocalLsPerf.current.reducedMotion)

@Composable
private fun quietSize() = LsMotion.tween<IntSize>(LsDurations.HERO_QUIET, LsEasing.Ease, reduced = LocalLsPerf.current.reducedMotion)

@Composable
private fun ColumnScope.HeroEyebrow(s: HeroSlide, quiet: Boolean) {
    AnimatedVisibility(
        visible = !quiet && s.eyebrow != null,
        enter = fadeIn(quietFade()) + expandVertically(quietSize(), expandFrom = Alignment.Bottom),
        exit = fadeOut(quietFade()) + shrinkVertically(quietSize(), shrinkTowards = Alignment.Bottom),
    ) {
        s.eyebrow?.let { LsEyebrow(it, Modifier.padding(bottom = 10.dp)) }
    }
}

@Composable
private fun HeroTitle(s: HeroSlide, quiet: Boolean) {
    val metrics = LocalLsMetrics.current
    val scale by animateFloatAsState(if (quiet) 0.72f else 1f, quietFade(), label = "heroTitle")
    Box(Modifier.graphicsLayer { scaleX = scale; scaleY = scale; transformOrigin = TransformOrigin(0f, 1f) }) {
        if (s.logoUrl != null || s.logoPainter != null) {
            TitleLogo(s.logoUrl, s.title, maxHeight = metrics.heroLogoHeight, painter = s.logoPainter)
        } else {
            LsText(s.title, style = LocalLsType.current.heroTitle, color = LocalLsColors.current.text, maxLines = 3)
        }
    }
}

@Composable
private fun ColumnScope.HeroDetails(s: HeroSlide, quiet: Boolean) {
    val mobile = LocalLsMetrics.current.isMobile
    val hasMeta = s.meta.isNotEmpty() || s.cert != null
    val score = s.score?.takeIf { !mobile }
    AnimatedVisibility(
        visible = !quiet && (hasMeta || score != null || s.description != null),
        enter = fadeIn(quietFade()) + expandVertically(quietSize(), expandFrom = Alignment.Top),
        exit = fadeOut(quietFade()) + shrinkVertically(quietSize(), shrinkTowards = Alignment.Top),
    ) {
        Column(Modifier.padding(top = if (mobile) 10.dp else 4.dp), verticalArrangement = Arrangement.spacedBy(if (mobile) 10.dp else 16.dp)) {
            if (hasMeta) HeroMeta(s)
            if (score != null) LsScore(score, s.scoreLabel, s.scoreValue, subLabel = s.scoreSubLabel)
            if (s.description != null) {
                LsText(s.description, Modifier.widthIn(max = 560.dp), style = LocalLsType.current.heroDesc, color = LocalLsColors.current.soft, maxLines = if (mobile) 2 else 3)
            }
        }
    }
}

@Composable
private fun HeroMeta(s: HeroSlide) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        s.meta.forEach { LsText(it, style = type.meta, color = colors.muted, maxLines = 1) }
        if (s.cert != null) LsText(s.cert, style = type.meta.copy(fontWeight = FontWeight.Bold), color = colors.text, maxLines = 1)
    }
}

@Composable
private fun HeroActions(quiet: Boolean, actions: @Composable RowScope.() -> Unit) {
    val metrics = LocalLsMetrics.current
    val reduced = LocalLsPerf.current.reducedMotion
    val top by animateDpAsState(
        if (quiet) 14.dp else if (metrics.isMobile) 14.dp else 22.dp,
        LsMotion.tween(LsDurations.HERO_QUIET, LsEasing.Ease, reduced = reduced), label = "heroActionsTop",
    )
    Row(
        Modifier.fillMaxWidth().padding(top = top),
        horizontalArrangement = Arrangement.spacedBy(if (metrics.isTv) 16.dp else if (metrics.isMobile) 8.dp else 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        content = actions,
    )
}

/** Note d'ensemble (`.rates-hero .score-sum`) : anneau coloré selon l'appréciation, score sur 10, appréciation et sous-libellé. */
@Composable
fun LsScore(score: String, label: String?, value: Double?, modifier: Modifier = Modifier, subLabel: String? = null) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val tone = when {
        value == null -> colors.text
        value >= 7.0 -> Color(0xFF46D369)
        value >= 5.5 -> Color(0xFFF5C518)
        else -> Color(0xFFFF6B5A)
    }
    val fraction = ((value ?: 0.0) / 10.0).toFloat().coerceIn(0f, 1f)
    val track = colors.ink.copy(alpha = 0.14f)
    val inner = colors.bg.copy(alpha = 0.88f)
    Row(
        modifier,
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(
            Modifier.size(56.dp).drawBehind {
                val r = size.minDimension / 2f
                drawCircle(track, radius = r)
                drawArc(tone, -90f, 360f * fraction, useCenter = true)
                drawCircle(inner, radius = r - 4.dp.toPx())
            },
            contentAlignment = Alignment.Center,
        ) {
            LsText(
                score,
                style = type.heroTitle.copy(fontSize = 19.sp, letterSpacing = (-0.02).em, lineHeight = 1.em),
                color = colors.text,
                maxLines = 1,
            )
        }
        if (label != null || subLabel != null) {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                if (label != null) LsText(label, style = type.rowTitle.copy(fontSize = 17.sp), color = colors.text, maxLines = 1)
                if (subLabel != null) LsText(subLabel, style = type.cardMeta.copy(fontSize = 12.sp), color = colors.dim, maxLines = 1)
            }
        }
    }
}

/**
 * Boutons de la une : Lecture (plein), Bande-annonce et Plus d'infos (translucides). Sur téléphone : trois boutons
 * compacts sur toute la largeur. « Plus d'infos » est réduit à son icône, avec une infobulle au survol.
 */
@Composable
fun RowScope.HeroButtons(
    onPlay: () -> Unit,
    onInfo: () -> Unit,
    onTrailer: (() -> Unit)? = null,
    trailerEnabled: Boolean = onTrailer != null,
    quiet: Boolean = false,
    playLabel: String = "Lecture",
    trailerLabel: String = "Bande-annonce",
    infoLabel: String = "Plus d’infos",
    playFocus: androidx.compose.ui.focus.FocusRequester? = null,
) {
    val metrics = LocalLsMetrics.current
    val mobile = metrics.isMobile
    val reduced = LocalLsPerf.current.reducedMotion
    val size = if (mobile) LsButtonSize.Compact else LsButtonSize.Regular
    val play by animateFloatAsState(if (quiet) 0.6f else 1f, LsMotion.tween(LsDurations.HERO_QUIET, LsEasing.Ease, reduced = reduced), label = "heroPlay")
    val fadeSpec = LsMotion.tween<Float>(LsDurations.HERO_QUIET, LsEasing.Ease, reduced = reduced)
    val sizeSpec = LsMotion.tween<IntSize>(LsDurations.HERO_QUIET, LsEasing.Ease, reduced = reduced)
    LsButton(playLabel, onPlay, (if (mobile) Modifier.weight(1f) else Modifier).graphicsLayer { alpha = play }, icon = LsIcons.Play, size = size, focusRequester = playFocus)
    if (mobile) {
        LsButton(trailerLabel, onTrailer ?: {}, Modifier.weight(1f), kind = LsButtonKind.Ghost, icon = LsIcons.Play, size = size, enabled = trailerEnabled)
        LsButton(null, onInfo, Modifier.size(40.dp), kind = LsButtonKind.Ghost, icon = LsIcons.Info, size = LsButtonSize.Compact, contentDescription = infoLabel)
    } else {
        AnimatedVisibility(
            visible = !quiet,
            enter = fadeIn(fadeSpec) + expandHorizontally(sizeSpec, expandFrom = Alignment.Start),
            exit = fadeOut(fadeSpec) + shrinkHorizontally(sizeSpec, shrinkTowards = Alignment.Start),
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(if (metrics.isTv) 16.dp else 10.dp), verticalAlignment = Alignment.CenterVertically) {
                LsButton(trailerLabel, onTrailer ?: {}, kind = LsButtonKind.Ghost, icon = LsIcons.Play, size = size, enabled = trailerEnabled)
                LsRoundButton(LsIcons.Info, onInfo, infoLabel)
            }
        }
    }
}

/** Position dans le carrousel de la une (`.hero-dots`) : un trait par diapositive, le courant à l'accent. Masquée sur téléphone. */
@Composable
fun HeroDots(count: Int, current: Int, onSelect: (Int) -> Unit, modifier: Modifier = Modifier) {
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        repeat(count) { i -> HeroDot(i, i == current) { onSelect(i) } }
    }
}

@Composable
private fun HeroDot(index: Int, current: Boolean, onClick: () -> Unit) {
    val colors = LocalLsColors.current
    val reduced = LocalLsPerf.current.reducedMotion
    val i = rememberLsInteraction()
    val target = if (current) colors.accent else colors.ink.copy(alpha = if (i.state.hoverVisible) 0.7f else 0.35f)
    val bg by androidx.compose.animation.animateColorAsState(target, LsMotion.tween(LsDurations.HOVER, LsEasing.Standard, reduced = reduced), label = "dotBg")
    val ring = ringAlpha(i.state.ringVisible)
    // Zone de clic de 24 dp autour d'un trait de 3 dp.
    Box(
        Modifier
            .ring(RingStyle(colors.text, 2.dp, 0.dp), 8.dp) { ring.value }
            // Télécommande : Gauche et Droite passent d'un bouton à l'autre, la une défile seule.
            .then(if (LocalLsMetrics.current.isTv) Modifier else Modifier.lsClickable(i, onClick, label = "Diapositive ${index + 1}"))
            .size(24.dp),
        contentAlignment = Alignment.Center,
    ) {
        Box(Modifier.size(24.dp, 3.dp).clip(RoundedCornerShape(50)).background(bg))
    }
}
