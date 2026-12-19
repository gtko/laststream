package app.laststream.ui.screens.player

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.keyframes
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.WhoStrings
import app.laststream.core.model.faces.FaceBox
import app.laststream.core.model.faces.FaceEvent
import app.laststream.core.model.faces.FaceGeometry
import app.laststream.core.model.faces.FaceMatch
import app.laststream.core.model.faces.FacePoint
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsText
import app.laststream.ui.design.lsClickable
import app.laststream.ui.design.rememberLsInteraction

/** Fond des étiquettes (`.lp-who-tag`). */
private val TagBg = Color(0xF00E0E12)

/**
 * Calque des visages (`.lp-who-faces`) : pendant l'analyse, visée aux coins et petits points qui respirent sur les repères
 * de chaque visage (façon iOS) ; ensuite, un cadre par visage qui se verrouille, avec son étiquette (nom, score, rôle).
 */
@Composable
internal fun WhoFaces(who: WhoController, modifier: Modifier = Modifier) {
    BoxWithConstraints(modifier.fillMaxSize()) {
        val vw = maxWidth.value
        val vh = maxHeight.value
        val result = who.analysis
        if (result == null) {
            who.spotted?.let { ScanLayer(it, vw, vh) }
            return@BoxWithConstraints
        }
        val s = WhoStrings.current
        result.matches.forEachIndexed { i, m ->
            val r = FaceGeometry.onScreen(m.box, result.width.toFloat(), result.height.toFloat(), vw, vh)
            FaceFrame(m, r, i == who.selected, below = r.bottom + 70f < vh, label = WhoLogic.tag(s, m), delayMs = i * 90) { who.select(i) }
        }
    }
}

/** Pendant l'analyse : visée et points sur chaque visage déjà repéré. */
@Composable
private fun ScanLayer(spot: FaceEvent.Spotted, vw: Float, vh: Float) {
    val w = spot.width.toFloat()
    val h = spot.height.toFloat()
    spot.faces.forEach { f ->
        ScanMarks(FaceGeometry.onScreen(f.box, w, h, vw, vh), f.landmarks.map { FaceGeometry.onScreen(it, w, h, vw, vh) })
    }
}

/** Visée d'un visage trouvé : coins qui respirent, points sur les yeux, le nez et la bouche (coordonnées en dp). */
@Composable
private fun ScanMarks(box: FaceBox, points: List<FacePoint>) {
    val accent = Ls.colors.accent
    val onMedia = Ls.colors.onMedia
    val t = rememberInfiniteTransition(label = "scan")
    val breathe by t.animateFloat(1f, 1.04f, infiniteRepeatable(tween(1200), RepeatMode.Reverse), label = "breathe")
    val pulse by t.animateFloat(0.35f, 1f, infiniteRepeatable(tween(700), RepeatMode.Reverse), label = "pulse")
    val appear = remember { Animatable(0f) }
    LaunchedEffect(Unit) { appear.animateTo(1f, tween(350)) }
    Canvas(Modifier.fillMaxSize()) {
        val a = appear.value
        drawAim(box, breathe * (1.35f - 0.35f * a), accent.copy(alpha = a))
        drawDots(box, points, pulse, accent.copy(alpha = 0.35f * a), onMedia.copy(alpha = a))
    }
}

/** Coins de la visée (`.lp-who-aim`), agrandis de [scale] autour du centre du visage. */
private fun DrawScope.drawAim(box: FaceBox, scale: Float, c: Color) {
    val k = density
    val w = box.width * k * scale
    val h = box.height * k * scale
    val left = (box.x + box.width / 2) * k - w / 2
    val top = (box.y + box.height / 2) * k - h / 2
    val len = 18.dp.toPx()
    val th = 3.dp.toPx()
    for (corner in listOf(Corner(left, top, 1, 1), Corner(left + w, top, -1, 1), Corner(left, top + h, 1, -1), Corner(left + w, top + h, -1, -1))) {
        val x0 = if (corner.dx > 0) corner.x else corner.x - len
        val y0 = if (corner.dy > 0) corner.y else corner.y - th
        drawRect(c, Offset(x0, y0), Size(len, th))
        drawRect(c, Offset(if (corner.dx > 0) corner.x else corner.x - th, if (corner.dy > 0) corner.y else corner.y - len), Size(th, len))
    }
}

/** Petits points sur les repères (yeux, nez, bouche), halo qui respire en alternance. */
private fun DrawScope.drawDots(box: FaceBox, points: List<FacePoint>, pulse: Float, halo: Color, dot: Color) {
    val k = density
    val r = (box.width * k * 0.025f).coerceIn(2.dp.toPx(), 4.dp.toPx())
    points.forEachIndexed { i, p ->
        val glow = if (i % 2 == 0) pulse else 1.35f - pulse
        drawCircle(halo.copy(alpha = halo.alpha * glow), r * 2.4f, Offset(p.x * k, p.y * k))
        drawCircle(dot, r, Offset(p.x * k, p.y * k))
    }
}

private data class Corner(val x: Float, val y: Float, val dx: Int, val dy: Int)

/** Cadre d'un visage (`.lp-who-face`) : plein si nommé, pointillé sinon, épais et coloré quand il est choisi. */
@Composable
private fun FaceFrame(m: FaceMatch, r: FaceBox, selected: Boolean, below: Boolean, label: String, delayMs: Int = 0, onClick: () -> Unit) {
    val colors = Ls.colors
    val i = rememberLsInteraction()
    val lit = selected || i.state.ringVisible || i.state.hoverVisible
    val lock = remember { Animatable(0f) }
    LaunchedEffect(Unit) { lock.animateTo(1f, keyframes { durationMillis = 600 + delayMs; 0f at delayMs; 0.6f at delayMs + 360 using CubicBezierEasing(0.2f, 0.9f, 0.3f, 1.2f) }) }
    val k = lock.value
    val scale = lockScale(k)
    Box(
        Modifier.offset(r.x.dp, r.y.dp).size(r.width.dp, r.height.dp)
            .graphicsLayer { alpha = (k / 0.6f).coerceAtMost(1f); scaleX = scale; scaleY = scale }
            .frameBorder(m.person == null, selected, lit, colors.accent, colors.onMedia)
            .lsClickable(i, onClick, label = label),
    )
    val tagY = if (below) r.bottom + 8f else r.y - 8f
    Box(Modifier.offset((r.x + r.width / 2 - 110f).dp, tagY.dp).widthIn(max = 220.dp).graphicsLayer { alpha = ((k - 0.5f) * 2).coerceIn(0f, 1f); translationY = if (below) 0f else -size.height }) {
        FaceTag(m, label, selected, Modifier.align(Alignment.TopCenter))
    }
}

/** Verrouillage (`lp-who-lock`) : de 1,35 à 0,97 puis 1. */
private fun lockScale(k: Float): Float = if (k < 0.6f) 1.35f - (0.38f * k / 0.6f) else 0.97f + 0.03f * ((k - 0.6f) / 0.4f)

private fun Modifier.frameBorder(unknown: Boolean, selected: Boolean, lit: Boolean, accent: Color, onMedia: Color): Modifier {
    val radius = 14.dp
    if (!unknown || selected) return border(if (selected) 3.dp else 2.dp, if (lit) accent else onMedia, RoundedCornerShape(radius))
    return drawBehind {
        val w = 2.dp.toPx()
        drawRoundRect(
            (if (lit) accent else onMedia.copy(alpha = 0.7f)), Offset(w / 2, w / 2), Size(size.width - w, size.height - w), CornerRadius(radius.toPx()),
            style = Stroke(w, pathEffect = PathEffect.dashPathEffect(floatArrayOf(6.dp.toPx(), 4.dp.toPx()))),
        )
    }
}

/** Étiquette sous le cadre (`.lp-who-tag`) : nom (score s'il est seulement probable) et rôle. */
@Composable
private fun FaceTag(m: FaceMatch, label: String, selected: Boolean, modifier: Modifier) {
    val colors = Ls.colors
    Column(
        modifier.clip(RoundedCornerShape(12.dp)).background(TagBg)
            .then(if (selected) Modifier.border(1.dp, colors.accent, RoundedCornerShape(12.dp)) else Modifier)
            .padding(horizontal = 12.dp, vertical = 6.dp)
            .widthIn(min = 120.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        LsText(label, style = Ls.type.cardTitle.copy(fontSize = 14.sp, textAlign = TextAlign.Center), color = colors.onMedia, maxLines = 2)
        val role = m.person?.role.orEmpty()
        if (role.isNotEmpty()) LsText(role, style = Ls.type.cardMeta.copy(fontSize = 12.sp, textAlign = TextAlign.Center), color = colors.onMedia.copy(alpha = 0.82f), maxLines = 1)
    }
}

/** Petite roue d'attente du panneau (`.lp-who-spin`). */
@Composable
internal fun WhoSpin(size: Dp = 16.dp) = SpinnerRing(size, 2.dp, 800)
