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
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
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

/** Fondu de l'image dans la page, mise en page large (`.s-a .scrim`). */
@Composable
private fun WideScrim(modifier: Modifier) {
    val bg = LocalLsColors.current.bg
    Box(modifier.background(Brush.horizontalGradient(0f to bg, 0.35f to bg.copy(alpha = 0.85f), 0.7f to bg.copy(alpha = 0f))))
    Box(modifier.background(Brush.verticalGradient(0f to bg.copy(alpha = 0.38f), 0.18f to bg.copy(alpha = 0f))))
    Box(
        modifier.background(
            Brush.verticalGradient(
                0.44f to bg.copy(alpha = 0f), 0.53f to bg.copy(alpha = 0.14f), 0.62f to bg.copy(alpha = 0.34f),
                0.72f to bg.copy(alpha = 0.58f), 0.82f to bg.copy(alpha = 0.8f), 0.91f to bg.copy(alpha = 0.94f), 1f to bg,
            ),
        ),
    )
}

/**
 * La une de l'accueil (`.hero`, style A « Cinéma ») :
 * - large (bureau, TV) : image plein cadre (16:9, 600 dp au moins), voiles à gauche et en bas, texte en bas à gauche sur la
 *   marge, pastilles numérotées en bas à droite ;
 * - téléphone : image en bandeau 16:9 sous la barre du haut, texte compact dessous, boutons sur toute la largeur.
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
    BoxWithConstraints(modifier.fillMaxWidth()) {
        val mobile = metrics.isMobile
        // 56,25 vw : largeur de l'écran entier (rail compris), borné à 80 % de la hauteur pour laisser respirer la rangée dessous.
        val screen = LocalLsScreen.current
        val vw = screen?.width ?: maxWidth
        val vh = screen?.height
        val baseHeight = maxOf(vw * 0.5625f, if (metrics.layout == LsLayout.Tablet) 520.dp else 600.dp)
        val height = when {
            mobile -> null
            !metrics.isTv && vh != null -> minOf(baseHeight, maxOf(vh * 0.80f, 520.dp))
            else -> baseHeight
        }
        Box(if (height != null) Modifier.fillMaxWidth().height(height) else Modifier.fillMaxWidth()) {
            Crossfade(slide, label = "heroSlide", animationSpec = LsMotion.tween<Float>(LsDurations.HERO_SLIDE, LsEasing.Ease, reduced = reduced)) { s ->
                if (mobile) MobileSlide(s, quiet, backgroundOverlay, actions) else WideSlide(s, quiet, backgroundOverlay, actions)
            }
            if (soundControl != null) {
                val endPad = metrics.gutter
                val bottomPad = if (mobile) 16.dp else if (dots != null) 76.dp else 28.dp
                Box(Modifier.align(Alignment.BottomEnd).padding(end = endPad, bottom = bottomPad)) { soundControl() }
            }
            if (dots != null && !mobile) {
                val a by animateFloatAsState(if (quiet) 0f else 1f, LsMotion.tween(LsDurations.HERO_QUIET, LsEasing.Ease, reduced = reduced), label = "dots")
                Box(Modifier.align(Alignment.BottomEnd).padding(end = metrics.gutter, bottom = if (metrics.layout == LsLayout.Wide) 28.dp else 22.dp).graphicsLayer { alpha = a }) { dots() }
            }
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
    Box(Modifier.fillMaxSize().background(LocalLsColors.current.surface2)) {
        LsImage(s.backdropUrl, null, Modifier.fillMaxSize(), painter = s.backdropPainter, alignment = BiasAlignment(0f, -0.5f))
        backgroundOverlay?.invoke(this)
        WideScrim(Modifier.matchParentSize())
        Column(
            Modifier.align(Alignment.BottomStart).padding(start = metrics.gutter, end = metrics.gutter, bottom = metrics.heroBottomPadding).widthIn(max = 600.dp),
        ) { HeroContent(s, quiet, actions) }
    }
}

@Composable
private fun MobileSlide(
    s: HeroSlide,
    quiet: Boolean,
    backgroundOverlay: (@Composable BoxScope.() -> Unit)?,
    actions: @Composable RowScope.() -> Unit,
) {
    val metrics = LocalLsMetrics.current
    val bg = LocalLsColors.current.bg
    Column(Modifier.fillMaxWidth().background(bg)) {
        Spacer(Modifier.height(metrics.topbarHeight))
        Box(Modifier.fillMaxWidth().aspectRatio(16f / 9f)) {
            LsImage(s.backdropUrl, null, Modifier.matchParentSize(), painter = s.backdropPainter, alignment = BiasAlignment(0f, -0.5f))
            backgroundOverlay?.invoke(this)
            Box(Modifier.matchParentSize().background(Brush.verticalGradient(0.58f to bg.copy(alpha = 0f), 0.74f to bg.copy(alpha = 0.4f), 0.88f to bg.copy(alpha = 0.8f), 1f to bg)))
        }
        Column(Modifier.padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 20.dp)) {
            HeroContent(s, quiet = false, actions)
        }
    }
}

@Composable
private fun ColumnScope.HeroContent(s: HeroSlide, quiet: Boolean, actions: @Composable RowScope.() -> Unit) {
    val metrics = LocalLsMetrics.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val reduced = LocalLsPerf.current.reducedMotion
    val mobile = metrics.isMobile
    val titleScale by animateFloatAsState(if (quiet) 0.72f else 1f, LsMotion.tween(LsDurations.HERO_QUIET, LsEasing.Ease, reduced = reduced), label = "heroTitle")
    val fadeSpec = LsMotion.tween<Float>(LsDurations.HERO_QUIET, LsEasing.Ease, reduced = reduced)
    val sizeSpec = LsMotion.tween<IntSize>(LsDurations.HERO_QUIET, LsEasing.Ease, reduced = reduced)
    val actionsTop by animateDpAsState(
        if (quiet) 14.dp else if (mobile) 12.dp else 22.dp,
        LsMotion.tween(LsDurations.HERO_QUIET, LsEasing.Ease, reduced = reduced),
        label = "heroActionsTop",
    )

    AnimatedVisibility(
        visible = !quiet && s.eyebrow != null,
        enter = fadeIn(fadeSpec) + expandVertically(sizeSpec, expandFrom = Alignment.Bottom),
        exit = fadeOut(fadeSpec) + shrinkVertically(sizeSpec, shrinkTowards = Alignment.Bottom),
    ) {
        s.eyebrow?.let { LsEyebrow(it, Modifier.padding(bottom = if (mobile) 10.dp else 20.dp)) }
    }
    Box(Modifier.graphicsLayer { scaleX = titleScale; scaleY = titleScale; transformOrigin = TransformOrigin(0f, 1f) }) {
        if (s.logoUrl != null || s.logoPainter != null) {
            TitleLogo(s.logoUrl, s.title, maxHeight = metrics.heroLogoHeight, painter = s.logoPainter)
        } else {
            LsText(s.title, style = type.heroTitle, color = colors.text)
        }
    }
    val hasDetails = s.meta.isNotEmpty() || s.cert != null || (s.score != null && !mobile) || s.description != null
    AnimatedVisibility(
        visible = !quiet && hasDetails,
        enter = fadeIn(fadeSpec) + expandVertically(sizeSpec, expandFrom = Alignment.Top),
        exit = fadeOut(fadeSpec) + shrinkVertically(sizeSpec, shrinkTowards = Alignment.Top),
    ) {
        Column(
            Modifier.padding(top = if (mobile) 10.dp else 16.dp),
            verticalArrangement = Arrangement.spacedBy(if (mobile) 10.dp else 16.dp),
        ) {
            if (s.meta.isNotEmpty() || s.cert != null) {
                Row(horizontalArrangement = Arrangement.spacedBy(if (mobile) 10.dp else 14.dp), verticalAlignment = Alignment.CenterVertically) {
                    s.meta.forEach { LsText(it, style = type.meta, color = colors.muted, maxLines = 1) }
                    if (s.cert != null) LsText(s.cert, style = type.meta.copy(fontWeight = FontWeight.Bold), color = colors.text, maxLines = 1)
                }
            }
            if (s.score != null && !mobile) LsScore(s.score, s.scoreLabel, s.scoreValue, subLabel = s.scoreSubLabel)
            if (s.description != null) {
                LsText(s.description, Modifier.widthIn(max = 560.dp), style = type.heroDesc, color = colors.soft, maxLines = if (mobile) 2 else 3)
            }
        }
    }
    Row(
        Modifier.fillMaxWidth().padding(top = actionsTop),
        horizontalArrangement = Arrangement.spacedBy(if (metrics.isTv) 20.dp else if (mobile) 8.dp else 12.dp),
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
 * compacts sur toute la largeur, « Plus d'infos » réduit à son icône.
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
            Row(horizontalArrangement = Arrangement.spacedBy(if (metrics.isTv) 20.dp else 12.dp), verticalAlignment = Alignment.CenterVertically) {
                LsButton(trailerLabel, onTrailer ?: {}, kind = LsButtonKind.Ghost, icon = LsIcons.Play, size = size, enabled = trailerEnabled)
                LsButton(infoLabel, onInfo, kind = LsButtonKind.Ghost, icon = LsIcons.Info, size = size)
            }
        }
    }
}

/** Pastilles numérotées du carrousel de la une (`.hero-dots`) : la courante à l'accent. Masquées sur téléphone. */
@Composable
fun HeroDots(count: Int, current: Int, onSelect: (Int) -> Unit, modifier: Modifier = Modifier) {
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        repeat(count) { i -> HeroDot(i, i == current) { onSelect(i) } }
    }
}

@Composable
private fun HeroDot(index: Int, current: Boolean, onClick: () -> Unit) {
    val colors = LocalLsColors.current
    val reduced = LocalLsPerf.current.reducedMotion
    val i = rememberLsInteraction()
    val spec = LsMotion.tween<Color>(LsDurations.HOVER, LsEasing.Standard, reduced = reduced)
    val bg by androidx.compose.animation.animateColorAsState(if (current) colors.accent else colors.bg.copy(alpha = 0.6f), spec, label = "dotBg")
    val fg by androidx.compose.animation.animateColorAsState(
        if (current) colors.onAccent else if (i.state.hoverVisible) colors.text else colors.muted, spec, label = "dotFg",
    )
    val ring = ringAlpha(i.state.ringVisible)
    val shape = RoundedCornerShape(50)
    Box(
        Modifier
            .ring(RingStyle(colors.text, 3.dp, 0.dp), 17.dp) { ring.value }
            .clip(shape)
            .background(bg)
            .border(1.dp, if (current) colors.accent else colors.ink.copy(alpha = 0.18f), shape)
            // Télécommande : Gauche et Droite passent d'un bouton à l'autre, la une défile seule.
            .then(if (LocalLsMetrics.current.isTv) Modifier else Modifier.lsClickable(i, onClick, label = "Diapositive ${index + 1}"))
            .height(34.dp)
            .widthIn(min = 34.dp)
            .padding(horizontal = 8.dp),
        contentAlignment = Alignment.Center,
    ) {
        LsText("${index + 1}", style = LocalLsType.current.chip, color = fg, maxLines = 1)
    }
}
