package app.laststream.ui.screens.discover

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FiniteAnimationSpec
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.model.Collections
import app.laststream.core.model.StreamingService
import app.laststream.ui.design.FocusableCard
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsPerf
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsDurations
import app.laststream.ui.design.LsEasing
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsMotion
import app.laststream.ui.design.LsText

/** Famille visuelle d'un service de streaming pour son badge vectoriel/typographique de repli. */
enum class ServiceLogoKind {
    Netflix, PrimeVideo, DisneyPlus, AppleTvPlus, CanalPlus, Max, ParamountPlus,
    Crunchyroll, Arte, FranceTv, Ocs, Adn, Mubi, PlutoTv, Generic,
}

/** Palette de marque d'une carte de service : couleur d'accent (halo/bordure) et dégradé de fond. */
@Immutable
data class ServiceBrand(
    val kind: ServiceLogoKind,
    val accent: Color,
    val start: Color,
    val end: Color,
    val outline: Boolean = false,
)

private val SERVICE_BRANDS: Map<String, ServiceBrand> = mapOf(
    "netflix" to ServiceBrand(ServiceLogoKind.Netflix, Color(0xFFE50914), Color(0xFF190406), Color(0xFF3E080D)),
    "prime-video" to ServiceBrand(ServiceLogoKind.PrimeVideo, Color(0xFF00A8E1), Color(0xFF061929), Color(0xFF0E3757)),
    "disney-plus" to ServiceBrand(ServiceLogoKind.DisneyPlus, Color(0xFF1E5BFF), Color(0xFF071447), Color(0xFF143CB8)),
    "apple-tv-plus" to ServiceBrand(ServiceLogoKind.AppleTvPlus, Color(0xFFE5E5EA), Color(0xFF141417), Color(0xFF2B2B30), outline = true),
    "canal-plus" to ServiceBrand(ServiceLogoKind.CanalPlus, Color(0xFFFFFFFF), Color(0xFF08080A), Color(0xFF1B1B20), outline = true),
    "max" to ServiceBrand(ServiceLogoKind.Max, Color(0xFF2E5BFF), Color(0xFF050E4F), Color(0xFF0F34CC)),
    "paramount-plus" to ServiceBrand(ServiceLogoKind.ParamountPlus, Color(0xFF0064FF), Color(0xFF041C54), Color(0xFF0B4CD4)),
    "crunchyroll" to ServiceBrand(ServiceLogoKind.Crunchyroll, Color(0xFFF47521), Color(0xFF2B1204), Color(0xFF6E2E08)),
    "arte" to ServiceBrand(ServiceLogoKind.Arte, Color(0xFFFA481C), Color(0xFF290C05), Color(0xFF5E1B0B)),
    "france-tv" to ServiceBrand(ServiceLogoKind.FranceTv, Color(0xFF00D1FF), Color(0xFF081433), Color(0xFF132D6B)),
    "ocs" to ServiceBrand(ServiceLogoKind.Ocs, Color(0xFFFF6600), Color(0xFF1C120C), Color(0xFF42230E)),
    "adn" to ServiceBrand(ServiceLogoKind.Adn, Color(0xFF0088FF), Color(0xFF071933), Color(0xFF0F3B70)),
    "mubi" to ServiceBrand(ServiceLogoKind.Mubi, Color(0xFF4F75FF), Color(0xFF061152), Color(0xFF1028A8)),
    "pluto-tv" to ServiceBrand(ServiceLogoKind.PlutoTv, Color(0xFFFFF200), Color(0xFF17171D), Color(0xFF2E2A12)),
)

/** Résout la marque d'un service à partir de son slug, avec repli propre sur sa couleur serveur. */
fun serviceBrand(slug: String, fallbackColor: String, outline: Boolean = false): ServiceBrand {
    SERVICE_BRANDS[slug.trim().lowercase()]?.let {
        return if (outline && !it.outline) it.copy(outline = true) else it
    }
    val c = hexColor(fallbackColor)
    return ServiceBrand(ServiceLogoKind.Generic, c, Color(0xFF15131E), c.copy(alpha = 0.55f), outline)
}

/** Facteur de zoom de la carte de service au survol ou au focus. */
internal fun serviceCardGrow(isTv: Boolean): Float = if (isTv) 1.07f else 1.05f

internal fun serviceLogoSizeDp(isMobile: Boolean): Dp = if (isMobile) 60.dp else 82.dp
internal fun serviceLogoRadiusDp(isMobile: Boolean): Dp = if (isMobile) 14.dp else 18.dp

/** Couleurs de fond de la carte : couleur de marque serveur si logo officiel présent, sinon dégradé sombre du repli. */
internal fun serviceCardBackgroundColors(service: StreamingService, brand: ServiceBrand, showOfficialLogo: Boolean): Pair<Color, Color> {
    if (!showOfficialLogo) return brand.start to brand.end
    val hex = service.color.trim()
    if (hex.equals("#17151f", ignoreCase = true) && brand.kind != ServiceLogoKind.Generic) return brand.start to brand.end
    val base = hex.removePrefix("#").takeIf { it.length == 6 }?.toLongOrNull(16)?.let { Color(0xFF000000 or it) }
        ?: return brand.start to brand.end
    return base to base
}

/**
 * Carte 16:9 d'un service de streaming : logo officiel TMDB (`logoUrl`) en carré arrondi net sur fond de marque,
 * repli vectoriel/typographique si absent ou en erreur, et animations au survol/focus (coupées si `reducedMotion`).
 */
@Composable
fun ServiceCard(service: StreamingService, onClick: () -> Unit, modifier: Modifier = Modifier, width: Dp = Dp.Unspecified) {
    val metrics = LocalLsMetrics.current
    val brand = serviceBrand(service.slug, service.color, service.outline)
    FocusableCard(
        onClick,
        modifier.width(width).semantics { contentDescription = service.name },
        grow = serviceCardGrow(metrics.isTv),
        contentDescription = service.name,
    ) {
        ServiceCardSurface(service, brand, active, metrics.cardRadius, Modifier.cardMedia(metrics.cardRadius))
    }
}

@Composable
private fun rememberServiceBorder(active: Boolean, outline: Boolean, accent: Color, reduced: Boolean): Pair<State<Color>, State<Dp>> {
    val base = if (outline) Color.White.copy(alpha = 0.88f) else Color.White.copy(alpha = 0.16f)
    val hover = if (outline) Color.White else lerp(accent, Color.White, 0.38f).copy(alpha = 0.92f)
    val specColor = LsMotion.tween<Color>(LsDurations.HOVER, LsEasing.Standard, reduced = reduced)
    val specDp = LsMotion.tween<Dp>(LsDurations.HOVER, LsEasing.Standard, reduced = reduced)
    val color = animateColorAsState(if (active) hover else base, specColor, label = "svcBorder")
    val width = animateDpAsState(if (active || outline) 2.dp else 1.dp, specDp, label = "svcBorderW")
    return color to width
}

@Composable
private fun rememberServiceLogoScale(active: Boolean, reduced: Boolean): State<Float> {
    val spec: FiniteAnimationSpec<Float> = if (reduced) snap() else spring(dampingRatio = 0.72f, stiffness = 320f)
    return animateFloatAsState(if (active && !reduced) 1.12f else 1f, spec, label = "svcLogo")
}

@Composable
private fun ServiceCardSurface(service: StreamingService, brand: ServiceBrand, active: Boolean, radius: Dp, mediaModifier: Modifier) {
    val colors = LocalLsColors.current
    val reduced = LocalLsPerf.current.reducedMotion
    val coverUrl = remember(service.slug) { Collections.serviceCoverBySlug(service.slug) }
    var coverFailed by remember(coverUrl) { mutableStateOf(false) }
    val showCover = coverUrl != null && !coverFailed
    val logoUrl = service.logoUrl?.takeIf { it.isNotBlank() }
    var logoFailed by remember(logoUrl) { mutableStateOf(false) }
    val showOfficialLogo = !showCover && logoUrl != null && !logoFailed
    val glow = animateFloatAsState(if (active) 1f else 0f, LsMotion.tween(LsDurations.HOVER, LsEasing.Standard, reduced = reduced), label = "svcGlow")
    val liftDp = animateFloatAsState(if (active && !reduced) -4f else 0f, LsMotion.tween(LsDurations.HOVER, LsEasing.Out, reduced = reduced), label = "svcLift")
    val logoScale = rememberServiceLogoScale(active, reduced)
    val (borderColor, borderWidth) = rememberServiceBorder(active, brand.outline, brand.accent, reduced)
    val sweep = rememberSweepProgress(active, reduced)
    val bgColors = serviceCardBackgroundColors(service, brand, showOfficialLogo)
    val innerPad = if (showCover || showOfficialLogo) Modifier else Modifier.padding(horizontal = 16.dp, vertical = 10.dp)
    Box(
        Modifier.fillMaxWidth().aspectRatio(16f / 9f)
            .graphicsLayer { translationY = liftDp.value.dp.toPx() }
            .then(mediaModifier)
            .serviceBackground(bgColors.first, bgColors.second, colors.ink, colors.shade)
            .serviceHalo(brand.accent) { glow.value }
            .serviceCardOverlay(radius, { sweep.value }, { borderColor.value }, { borderWidth.value })
            .then(innerPad),
        contentAlignment = Alignment.Center,
    ) {
        when {
            showCover -> LsImage(
                coverUrl, service.name,
                Modifier.testTag("service-logo-${service.slug}").fillMaxSize()
                    .graphicsLayer { val s = logoScale.value; scaleX = s; scaleY = s },
                contentScale = ContentScale.Crop,
                fallback = { LaunchedEffect(coverUrl) { coverFailed = true } },
            )
            showOfficialLogo -> ServiceOfficialLogo(service, logoUrl, { logoScale.value }) { logoFailed = true }
            else -> Box(Modifier.graphicsLayer { val s = logoScale.value; scaleX = s; scaleY = s }, contentAlignment = Alignment.Center) {
                ServiceBrandMark(brand, service.name)
            }
        }
    }
}

@Composable
private fun ServiceOfficialLogo(service: StreamingService, logoUrl: String, logoScale: () -> Float, onError: () -> Unit) {
    val isMobile = LocalLsMetrics.current.isMobile
    val lite = LocalLsPerf.current.lite
    val shade = LocalLsColors.current.shade
    val shape = RoundedCornerShape(serviceLogoRadiusDp(isMobile))
    Box(
        Modifier.testTag("service-logo-${service.slug}")
            .graphicsLayer { val s = logoScale(); scaleX = s; scaleY = s }
            .size(serviceLogoSizeDp(isMobile))
            .shadow(if (lite) 0.dp else 8.dp, shape, ambientColor = shade, spotColor = shade)
            .clip(shape)
            .border(1.dp, Color.White.copy(alpha = 0.14f), shape),
        contentAlignment = Alignment.Center,
    ) {
        LsImage(service.logoUrl, service.name, Modifier.fillMaxSize(), contentScale = ContentScale.Crop, fallback = { LaunchedEffect(logoUrl) { onError() } })
    }
}

@Composable
private fun rememberSweepProgress(active: Boolean, reduced: Boolean): Animatable<Float, *> {
    val sweep = remember { Animatable(-0.6f) }
    LaunchedEffect(active, reduced) {
        if (active && !reduced) {
            sweep.snapTo(-0.6f)
            sweep.animateTo(1.6f, tween(durationMillis = 550, easing = LsEasing.Out))
        } else {
            sweep.snapTo(-0.6f)
        }
    }
    return sweep
}

private fun Modifier.serviceBackground(start: Color, end: Color, ink: Color, shade: Color): Modifier = drawBehind {
    if (start == end) drawRect(start) else drawRect(Brush.linearGradient(listOf(start, end)))
    drawRect(Brush.linearGradient(listOf(ink.copy(alpha = 0.12f), shade.copy(alpha = 0.18f))))
}

private fun Modifier.serviceHalo(accent: Color, glow: () -> Float): Modifier = drawBehind {
    val g = glow()
    if (g <= 0.01f) return@drawBehind
    val bright = lerp(accent, Color.White, 0.36f)
    drawRect(
        Brush.radialGradient(
            0f to bright.copy(alpha = 0.45f * g), 0.55f to accent.copy(alpha = 0.24f * g), 1f to Color.Transparent,
            center = Offset(size.width * 0.5f, size.height * 0.5f), radius = size.maxDimension * 0.78f,
        ),
    )
}

private fun Modifier.serviceCardOverlay(radius: Dp, sweep: () -> Float, borderColor: () -> Color, borderWidth: () -> Dp): Modifier = drawWithContent {
    drawContent()
    val p = sweep()
    if (p > -0.55f && p < 1.55f) {
        val (w, h) = size.width to size.height
        val (cx, cy) = (p * (w + h * 0.5f) - h * 0.25f) to (h * 0.5f)
        val (dx, dy) = (w * 0.22f) to (h * 0.22f)
        drawRect(
            Brush.linearGradient(
                0f to Color.Transparent, 0.35f to Color.White.copy(alpha = 0.08f),
                0.5f to Color.White.copy(alpha = 0.26f), 0.65f to Color.White.copy(alpha = 0.08f), 1f to Color.Transparent,
                start = Offset(cx - dx, cy - dy), end = Offset(cx + dx, cy + dy),
            ),
        )
    }
    val bw = borderWidth().toPx()
    val half = bw / 2f
    drawRoundRect(borderColor(), Offset(half, half), Size(size.width - bw, size.height - bw), CornerRadius((radius.toPx() - half).coerceAtLeast(0f)), style = Stroke(bw))
}

private val SERVICE_MARKS: Map<ServiceLogoKind, @Composable (String) -> Unit> = mapOf(
    ServiceLogoKind.Netflix to { MarkLabel("NETFLIX", 24.sp, Color(0xFFE50914), spacing = 2.sp, maxLines = 2, align = TextAlign.Center) },
    ServiceLogoKind.PrimeVideo to { PrimeVideoMark() },
    ServiceLogoKind.DisneyPlus to { DisneyPlusMark() },
    ServiceLogoKind.AppleTvPlus to { AppleTvMark() },
    ServiceLogoKind.CanalPlus to { CanalPlusMark() },
    ServiceLogoKind.Max to { MaxMark() },
    ServiceLogoKind.ParamountPlus to { ParamountMark() },
    ServiceLogoKind.Crunchyroll to { CrunchyrollMark() },
    ServiceLogoKind.Arte to { MarkLabel("arte", 28.sp, Color(0xFFFA481C), spacing = 1.sp, maxLines = 2, align = TextAlign.Center) },
    ServiceLogoKind.FranceTv to { FranceTvMark() },
    ServiceLogoKind.Ocs to { MarkLabel("OCS", 26.sp, Color(0xFFFF7A1A), spacing = 3.sp, maxLines = 2, align = TextAlign.Center) },
    ServiceLogoKind.Adn to { MarkLabel("ADN", 26.sp, Color(0xFF3DA5FF), spacing = 3.sp, maxLines = 2, align = TextAlign.Center) },
    ServiceLogoKind.Mubi to { MubiMark() },
    ServiceLogoKind.PlutoTv to { PlutoTvMark() },
)

@Composable
private fun ServiceBrandMark(brand: ServiceBrand, name: String) {
    SERVICE_MARKS[brand.kind]?.invoke(name) ?: MarkLabel(name, 19.sp, spacing = 0.5.sp, maxLines = 2, align = TextAlign.Center)
}

@Composable
private fun MarkLabel(
    text: String,
    size: TextUnit,
    color: Color = Color.White,
    weight: FontWeight = FontWeight.Black,
    style: FontStyle = FontStyle.Normal,
    spacing: TextUnit = TextUnit.Unspecified,
    maxLines: Int = 1,
    align: TextAlign = TextAlign.Start,
) = LsText(text, style = LocalLsType.current.tileName.copy(fontSize = size, fontWeight = weight, fontStyle = style, letterSpacing = spacing), color = color, maxLines = maxLines, align = align)

@Composable
private fun PrimeVideoMark() = Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(2.dp)) {
    MarkLabel("prime video", 20.sp, weight = FontWeight.ExtraBold)
    Canvas(Modifier.width(74.dp).height(12.dp)) {
        val arc = Path().apply { moveTo(size.width * 0.08f, size.height * 0.25f); quadraticTo(size.width * 0.5f, size.height * 1.15f, size.width * 0.88f, size.height * 0.35f) }
        drawPath(arc, Color(0xFF00A8E1), style = Stroke(2.6.dp.toPx(), cap = StrokeCap.Round))
        val tip = Path().apply { moveTo(size.width * 0.80f, size.height * 0.22f); lineTo(size.width * 0.91f, size.height * 0.32f); lineTo(size.width * 0.84f, size.height * 0.72f) }
        drawPath(tip, Color(0xFF00A8E1), style = Stroke(2.2.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
    }
}

@Composable
private fun DisneyPlusMark() = Column(horizontalAlignment = Alignment.CenterHorizontally) {
    Canvas(Modifier.width(92.dp).height(16.dp)) {
        val arc = Path().apply { moveTo(size.width * 0.06f, size.height * 0.92f); quadraticTo(size.width * 0.48f, -size.height * 0.35f, size.width * 0.92f, size.height * 0.78f) }
        drawPath(arc, Brush.horizontalGradient(listOf(Color(0xFF38BDF8), Color.White, Color(0xFF60A5FA))), style = Stroke(2.4.dp.toPx(), cap = StrokeCap.Round))
    }
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(2.dp)) {
        MarkLabel("Disney", 23.sp, style = FontStyle.Italic)
        MarkLabel("+", 24.sp, Color(0xFF60A5FA))
    }
}

@Composable
private fun AppleTvMark() = Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
    Box(Modifier.clip(RoundedCornerShape(8.dp)).background(Color.White.copy(alpha = 0.14f)).padding(horizontal = 8.dp, vertical = 3.dp), contentAlignment = Alignment.Center) {
        MarkLabel("", 20.sp, weight = FontWeight.Bold)
    }
    MarkLabel("tv+", 26.sp, weight = FontWeight.Bold, spacing = (-0.5).sp)
}

@Composable
private fun CanalPlusMark() = Row(Modifier.border(1.5.dp, Color.White, RoundedCornerShape(4.dp)).padding(horizontal = 10.dp, vertical = 5.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(3.dp)) {
    MarkLabel("CANAL", 19.sp, spacing = 1.5.sp)
    MarkLabel("+", 21.sp)
}

@Composable
private fun MaxMark() = Row(verticalAlignment = Alignment.CenterVertically) {
    MarkLabel("m", 29.sp); MarkLabel("a", 29.sp, Color(0xFF93C5FD)); MarkLabel("x", 29.sp)
}

@Composable
private fun ParamountMark() = Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
    Canvas(Modifier.width(56.dp).height(20.dp)) {
        val peak = Path().apply { moveTo(size.width * 0.14f, size.height); lineTo(size.width * 0.5f, size.height * 0.25f); lineTo(size.width * 0.86f, size.height); close() }
        drawPath(peak, Color.White.copy(alpha = 0.9f))
        listOf(0.18f to 0.55f, 0.34f to 0.22f, 0.5f to 0.1f, 0.66f to 0.22f, 0.82f to 0.55f).forEach { (fx, fy) ->
            drawCircle(Color.White, radius = 1.8.dp.toPx(), center = Offset(size.width * fx, size.height * fy))
        }
    }
    MarkLabel("Paramount+", 16.sp, weight = FontWeight.ExtraBold)
}

@Composable
private fun CrunchyrollMark() = Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
    Canvas(Modifier.size(26.dp)) {
        drawCircle(Color(0xFFF47521)); drawCircle(Color(0xFF2B1204), radius = size.minDimension * 0.31f, center = Offset(size.width * 0.58f, size.height * 0.5f))
        drawCircle(Color(0xFFF47521), radius = size.minDimension * 0.13f, center = Offset(size.width * 0.64f, size.height * 0.48f))
    }
    MarkLabel("Crunchyroll", 18.sp, weight = FontWeight.ExtraBold)
}

@Composable
private fun FranceTvMark() = Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(2.dp)) {
    MarkLabel("france", 21.sp, weight = FontWeight.Bold); MarkLabel("·", 26.sp, Color(0xFF00D1FF)); MarkLabel("tv", 21.sp)
}

@Composable
private fun MubiMark() = Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
    MarkLabel("MUBI", 22.sp, spacing = 1.5.sp)
    Canvas(Modifier.size(20.dp)) {
        val r = 2.4.dp.toPx()
        listOf(0.2f to 0.25f, 0.55f to 0.25f, 0.2f to 0.55f, 0.55f to 0.55f, 0.88f to 0.55f, 0.2f to 0.85f, 0.55f to 0.85f).forEach { (x, y) -> drawCircle(Color.White, r, Offset(size.width * x, size.height * y)) }
    }
}

@Composable
private fun PlutoTvMark() = Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
    Canvas(Modifier.size(22.dp)) {
        drawOval(Color(0xFFFFF200), topLeft = Offset(0f, size.height * 0.2f), size = Size(size.width, size.height * 0.6f)); drawCircle(Color(0xFF17171D), radius = size.minDimension * 0.22f)
    }
    MarkLabel("pluto tv", 20.sp)
}
