package app.laststream.ui.screens.discover

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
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
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.model.StreamingService
import app.laststream.ui.design.FocusableCard
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsPerf
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsDurations
import app.laststream.ui.design.LsEasing
import app.laststream.ui.design.LsMotion
import app.laststream.ui.design.LsText

/** Famille visuelle d'un service de streaming pour son badge vectoriel/typographique. */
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
    SERVICE_BRANDS[slug.trim().lowercase()]?.let { return it }
    val c = hexColor(fallbackColor)
    return ServiceBrand(
        kind = ServiceLogoKind.Generic,
        accent = c,
        start = Color(0xFF15131E),
        end = c.copy(alpha = 0.55f),
        outline = outline,
    )
}

/** Facteur de zoom de la carte de service au survol ou au focus. */
internal fun serviceCardGrow(isTv: Boolean): Float = if (isTv) 1.07f else 1.05f

/**
 * Carte 16:9 d'un service de streaming : dégradé de marque, logo vectoriel/typographique fidèle et animation de
 * survol/focus (halo coloré, léger soulèvement et zoom du logo, coupés si `reducedMotion` est actif).
 */
@Composable
fun ServiceCard(
    service: StreamingService,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    width: Dp = Dp.Unspecified,
) {
    val metrics = LocalLsMetrics.current
    val brand = serviceBrand(service.slug, service.color, service.outline)
    FocusableCard(
        onClick,
        modifier.width(width).semantics { contentDescription = service.name },
        grow = serviceCardGrow(metrics.isTv),
        contentDescription = service.name,
    ) {
        ServiceCardSurface(brand, service.name, active, metrics.cardRadius, Modifier.cardMedia(metrics.cardRadius))
    }
}

@Composable
private fun ServiceCardSurface(
    brand: ServiceBrand,
    name: String,
    active: Boolean,
    radius: Dp,
    mediaModifier: Modifier,
) {
    val reduced = LocalLsPerf.current.reducedMotion
    val glow by animateFloatAsState(if (active) 1f else 0f, LsMotion.tween(LsDurations.HOVER, LsEasing.Standard, reduced = reduced), label = "svcGlow")
    val liftDp by animateFloatAsState(if (active) -3f else 0f, LsMotion.tween(LsDurations.HOVER, LsEasing.Out, reduced = reduced), label = "svcLift")
    val logoScale by animateFloatAsState(if (active) 1.06f else 1f, LsMotion.tween(LsDurations.MED, LsEasing.Out, reduced = reduced), label = "svcLogo")
    val baseBorder = if (brand.outline) Color.White.copy(alpha = 0.28f) else brand.accent.copy(alpha = 0.24f)
    val borderColor by animateColorAsState(if (active) brand.accent.copy(alpha = 0.9f) else baseBorder, LsMotion.tween(LsDurations.HOVER, LsEasing.Standard, reduced = reduced), label = "svcBorder")
    Box(
        Modifier.fillMaxWidth().aspectRatio(16f / 9f)
            .graphicsLayer { translationY = liftDp.dp.toPx() }
            .then(mediaModifier)
            .background(Brush.linearGradient(listOf(brand.start, brand.end)))
            .serviceHalo(brand.accent, glow)
            .border(if (active) 1.5.dp else 1.dp, borderColor, RoundedCornerShape(radius))
            .padding(horizontal = 16.dp, vertical = 12.dp),
        contentAlignment = Alignment.Center,
    ) {
        Box(Modifier.graphicsLayer { scaleX = logoScale; scaleY = logoScale }, contentAlignment = Alignment.Center) {
            ServiceBrandMark(brand, name)
        }
    }
}

private fun Modifier.serviceHalo(accent: Color, glow: Float): Modifier = drawBehind {
    if (glow <= 0.01f) return@drawBehind
    drawRect(
        Brush.radialGradient(
            colors = listOf(accent.copy(alpha = 0.34f * glow), Color.Transparent),
            center = Offset(size.width * 0.5f, size.height * 0.5f),
            radius = size.maxDimension * 0.72f,
        ),
    )
}

private val SERVICE_MARKS: Map<ServiceLogoKind, @Composable (String) -> Unit> = mapOf(
    ServiceLogoKind.Netflix to { WordMark("NETFLIX", Color(0xFFE50914), 24.sp, letterSpacing = 2.sp) },
    ServiceLogoKind.PrimeVideo to { PrimeVideoMark() },
    ServiceLogoKind.DisneyPlus to { DisneyPlusMark() },
    ServiceLogoKind.AppleTvPlus to { AppleTvMark() },
    ServiceLogoKind.CanalPlus to { CanalPlusMark() },
    ServiceLogoKind.Max to { MaxMark() },
    ServiceLogoKind.ParamountPlus to { ParamountMark() },
    ServiceLogoKind.Crunchyroll to { CrunchyrollMark() },
    ServiceLogoKind.Arte to { WordMark("arte", Color(0xFFFA481C), 28.sp, letterSpacing = 1.sp) },
    ServiceLogoKind.FranceTv to { FranceTvMark() },
    ServiceLogoKind.Ocs to { WordMark("OCS", Color(0xFFFF7A1A), 26.sp, letterSpacing = 3.sp) },
    ServiceLogoKind.Adn to { WordMark("ADN", Color(0xFF3DA5FF), 26.sp, letterSpacing = 3.sp) },
    ServiceLogoKind.Mubi to { MubiMark() },
    ServiceLogoKind.PlutoTv to { PlutoTvMark() },
)

@Composable
private fun ServiceBrandMark(brand: ServiceBrand, name: String) {
    val render = SERVICE_MARKS[brand.kind]
    if (render != null) render(name) else WordMark(name, Color.White, 19.sp, letterSpacing = 0.5.sp)
}

@Composable
private fun WordMark(text: String, color: Color, size: androidx.compose.ui.unit.TextUnit, letterSpacing: androidx.compose.ui.unit.TextUnit) {
    LsText(
        text,
        style = LocalLsType.current.tileName.copy(fontSize = size, fontWeight = FontWeight.Black, letterSpacing = letterSpacing),
        color = color,
        maxLines = 2,
        align = TextAlign.Center,
    )
}

@Composable
private fun PrimeVideoMark() {
    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(2.dp)) {
        LsText(
            "prime video",
            style = LocalLsType.current.tileName.copy(fontSize = 20.sp, fontWeight = FontWeight.ExtraBold),
            color = Color.White,
            maxLines = 1,
        )
        Canvas(Modifier.width(74.dp).height(12.dp)) {
            val stroke = Stroke(width = 2.6.dp.toPx(), cap = StrokeCap.Round)
            val arc = Path().apply {
                moveTo(size.width * 0.08f, size.height * 0.25f)
                quadraticTo(size.width * 0.5f, size.height * 1.15f, size.width * 0.88f, size.height * 0.35f)
            }
            drawPath(arc, Color(0xFF00A8E1), style = stroke)
            val tip = Path().apply {
                moveTo(size.width * 0.80f, size.height * 0.22f)
                lineTo(size.width * 0.91f, size.height * 0.32f)
                lineTo(size.width * 0.84f, size.height * 0.72f)
            }
            drawPath(tip, Color(0xFF00A8E1), style = Stroke(width = 2.2.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
        }
    }
}

@Composable
private fun DisneyPlusMark() {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Canvas(Modifier.width(92.dp).height(16.dp)) {
            val arc = Path().apply {
                moveTo(size.width * 0.06f, size.height * 0.92f)
                quadraticTo(size.width * 0.48f, -size.height * 0.35f, size.width * 0.92f, size.height * 0.78f)
            }
            drawPath(
                arc,
                Brush.horizontalGradient(listOf(Color(0xFF38BDF8), Color.White, Color(0xFF60A5FA))),
                style = Stroke(width = 2.4.dp.toPx(), cap = StrokeCap.Round),
            )
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(2.dp)) {
            LsText("Disney", style = LocalLsType.current.tileName.copy(fontSize = 23.sp, fontWeight = FontWeight.Black, fontStyle = FontStyle.Italic), color = Color.White, maxLines = 1)
            LsText("+", style = LocalLsType.current.tileName.copy(fontSize = 24.sp, fontWeight = FontWeight.Black), color = Color(0xFF60A5FA), maxLines = 1)
        }
    }
}

@Composable
private fun AppleTvMark() {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Box(
            Modifier.clip(RoundedCornerShape(8.dp)).background(Color.White.copy(alpha = 0.14f)).padding(horizontal = 8.dp, vertical = 3.dp),
            contentAlignment = Alignment.Center,
        ) {
            LsText("", style = LocalLsType.current.tileName.copy(fontSize = 20.sp, fontWeight = FontWeight.Bold), color = Color.White, maxLines = 1)
        }
        LsText("tv+", style = LocalLsType.current.tileName.copy(fontSize = 26.sp, fontWeight = FontWeight.Bold, letterSpacing = (-0.5).sp), color = Color.White, maxLines = 1)
    }
}

@Composable
private fun CanalPlusMark() {
    Row(
        Modifier.border(1.5.dp, Color.White, RoundedCornerShape(4.dp)).padding(horizontal = 10.dp, vertical = 5.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        LsText("CANAL", style = LocalLsType.current.tileName.copy(fontSize = 19.sp, fontWeight = FontWeight.Black, letterSpacing = 1.5.sp), color = Color.White, maxLines = 1)
        LsText("+", style = LocalLsType.current.tileName.copy(fontSize = 21.sp, fontWeight = FontWeight.Black), color = Color.White, maxLines = 1)
    }
}

@Composable
private fun MaxMark() {
    Row(verticalAlignment = Alignment.CenterVertically) {
        LsText("m", style = LocalLsType.current.tileName.copy(fontSize = 29.sp, fontWeight = FontWeight.Black), color = Color.White, maxLines = 1)
        LsText("a", style = LocalLsType.current.tileName.copy(fontSize = 29.sp, fontWeight = FontWeight.Black), color = Color(0xFF93C5FD), maxLines = 1)
        LsText("x", style = LocalLsType.current.tileName.copy(fontSize = 29.sp, fontWeight = FontWeight.Black), color = Color.White, maxLines = 1)
    }
}

@Composable
private fun ParamountMark() {
    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Canvas(Modifier.width(56.dp).height(20.dp)) {
            val peak = Path().apply {
                moveTo(size.width * 0.14f, size.height)
                lineTo(size.width * 0.5f, size.height * 0.25f)
                lineTo(size.width * 0.86f, size.height)
                close()
            }
            drawPath(peak, Color.White.copy(alpha = 0.9f))
            val dots = listOf(0.18f to 0.55f, 0.34f to 0.22f, 0.5f to 0.1f, 0.66f to 0.22f, 0.82f to 0.55f)
            dots.forEach { (fx, fy) -> drawCircle(Color.White, radius = 1.8.dp.toPx(), center = Offset(size.width * fx, size.height * fy)) }
        }
        LsText("Paramount+", style = LocalLsType.current.tileName.copy(fontSize = 16.sp, fontWeight = FontWeight.ExtraBold), color = Color.White, maxLines = 1)
    }
}

@Composable
private fun CrunchyrollMark() {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Canvas(Modifier.size(26.dp)) {
            drawCircle(Color(0xFFF47521))
            drawCircle(Color(0xFF2B1204), radius = size.minDimension * 0.31f, center = Offset(size.width * 0.58f, size.height * 0.5f))
            drawCircle(Color(0xFFF47521), radius = size.minDimension * 0.13f, center = Offset(size.width * 0.64f, size.height * 0.48f))
        }
        LsText("Crunchyroll", style = LocalLsType.current.tileName.copy(fontSize = 18.sp, fontWeight = FontWeight.ExtraBold), color = Color.White, maxLines = 1)
    }
}

@Composable
private fun FranceTvMark() {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(2.dp)) {
        LsText("france", style = LocalLsType.current.tileName.copy(fontSize = 21.sp, fontWeight = FontWeight.Bold), color = Color.White, maxLines = 1)
        LsText("·", style = LocalLsType.current.tileName.copy(fontSize = 26.sp, fontWeight = FontWeight.Black), color = Color(0xFF00D1FF), maxLines = 1)
        LsText("tv", style = LocalLsType.current.tileName.copy(fontSize = 21.sp, fontWeight = FontWeight.Black), color = Color.White, maxLines = 1)
    }
}

@Composable
private fun MubiMark() {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        LsText("MUBI", style = LocalLsType.current.tileName.copy(fontSize = 22.sp, fontWeight = FontWeight.Black, letterSpacing = 1.5.sp), color = Color.White, maxLines = 1)
        Canvas(Modifier.size(20.dp)) {
            val r = 2.4.dp.toPx()
            val pts = listOf(0.2f to 0.25f, 0.55f to 0.25f, 0.2f to 0.55f, 0.55f to 0.55f, 0.88f to 0.55f, 0.2f to 0.85f, 0.55f to 0.85f)
            pts.forEach { (x, y) -> drawCircle(Color.White, r, Offset(size.width * x, size.height * y)) }
        }
    }
}

@Composable
private fun PlutoTvMark() {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Canvas(Modifier.size(22.dp)) {
            drawOval(Color(0xFFFFF200), topLeft = Offset(0f, size.height * 0.2f), size = Size(size.width, size.height * 0.6f))
            drawCircle(Color(0xFF17171D), radius = size.minDimension * 0.22f)
        }
        LsText("pluto tv", style = LocalLsType.current.tileName.copy(fontSize = 20.sp, fontWeight = FontWeight.Black), color = Color.White, maxLines = 1)
    }
}
