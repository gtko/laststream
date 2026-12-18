package app.laststream.ui.design

import androidx.compose.foundation.Canvas
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale

private const val HERO_VIEWBOX = 128f
private val INK = Color(0xFF12141DL)
private val VISOR_DARK = Color(0xFF0F172AL)

/** Rendu vectoriel natif de l'avatar héros (`hero:<famille>:<graine>`) sans parseur SVG. */
@Composable
internal fun HeroAvatarCanvas(family: String, seed: String, modifier: Modifier = Modifier) {
    val a = remember(family, seed) { HeroAvatarSvg.appearance(family, seed) }
    Canvas(modifier) {
        val factor = size.minDimension / HERO_VIEWBOX
        scale(scaleX = factor, scaleY = factor, pivot = Offset.Zero) {
            drawHeroBackdrop(a)
            drawHeroTorso(a)
            drawHeroHead(a)
            drawHeroHeadgear(a)
            drawHeroEyes(a)
            drawHeroSmile()
        }
    }
}

private fun DrawScope.drawHeroBackdrop(a: HeroAppearance) {
    val main = Color(a.main)
    val dark = Color(a.dark)
    val acc = Color(a.acc)
    drawRect(
        brush = Brush.radialGradient(listOf(main, dark), center = Offset(64f, 54f), radius = 90f),
        size = Size(HERO_VIEWBOX, HERO_VIEWBOX),
    )
    drawCircle(acc.copy(alpha = 0.22f), radius = 46f, center = Offset(64f, 54f), style = Stroke(1.5f))
}

private fun DrawScope.drawHeroTorso(a: HeroAppearance) {
    val cape = Path().apply {
        moveTo(18f, 128f)
        cubicTo(20f, 96f, 36f, 86f, 64f, 86f)
        cubicTo(92f, 86f, 108f, 96f, 110f, 128f)
        close()
    }
    drawPath(cape, Color(a.dark))
    val torso = Path().apply {
        moveTo(28f, 128f)
        cubicTo(30f, 98f, 42f, 90f, 64f, 90f)
        cubicTo(86f, 90f, 98f, 98f, 100f, 128f)
        close()
    }
    drawPath(torso, Color(a.main))
    drawPath(torso, INK, style = Stroke(2.5f))
    drawHeroEmblem(a.emblem, Color(a.acc))
}

private fun DrawScope.drawHeroEmblem(kind: Int, acc: Color) {
    when (kind) {
        0 -> drawPath(polygonPath(64f to 96f, 71f to 109f, 64f to 122f, 57f to 109f), acc)
        1 -> drawPath(
            polygonPath(
                64f to 95f, 67f to 104f, 76f to 104f, 69f to 110f, 72f to 119f,
                64f to 113f, 56f to 119f, 59f to 110f, 52f to 104f, 61f to 104f,
            ),
            acc,
        )
        else -> {
            drawCircle(acc, radius = 9f, center = Offset(64f, 109f), style = Stroke(3f))
            drawCircle(acc, radius = 3.5f, center = Offset(64f, 109f))
        }
    }
}

private fun DrawScope.drawHeroHead(a: HeroAppearance) {
    val skin = Color(a.skin)
    drawRoundRect(skin, topLeft = Offset(55f, 76f), size = Size(18f, 18f), cornerRadius = CornerRadius(6f))
    drawRoundRect(INK, topLeft = Offset(55f, 76f), size = Size(18f, 18f), cornerRadius = CornerRadius(6f), style = Stroke(2f))
    drawOval(skin, topLeft = Offset(41f, 30f), size = Size(46f, 52f))
    drawOval(INK, topLeft = Offset(41f, 30f), size = Size(46f, 52f), style = Stroke(2.5f))
}

private fun DrawScope.drawHeroHeadgear(a: HeroAppearance) {
    val acc = Color(a.acc)
    val hair = Color(a.hair)
    when {
        a.family == "vilains" -> {
            drawFilledStroked(polygonPath(41f to 44f, 34f to 22f, 52f to 36f), acc, INK, 2f)
            drawFilledStroked(polygonPath(87f to 44f, 94f to 22f, 76f to 36f), acc, INK, 2f)
            drawFilledStroked(hairCapPath(41f, 50f, 32f, 44f), hair, INK, 2f)
        }
        a.family == "scifi" -> {
            val arc = Path().apply {
                moveTo(39f, 54f)
                cubicTo(39f, 28f, 89f, 28f, 89f, 54f)
            }
            drawPath(arc, acc, style = Stroke(4f, cap = StrokeCap.Round))
            drawRoundRect(VISOR_DARK, Offset(44f, 47f), Size(40f, 14f), CornerRadius(7f))
            drawRoundRect(acc, Offset(44f, 47f), Size(40f, 14f), CornerRadius(7f), style = Stroke(2f))
        }
        a.family == "fantasy" ->
            drawFilledStroked(polygonPath(40f to 42f, 50f to 24f, 64f to 34f, 78f to 24f, 88f to 42f), acc, INK, 2f)
        a.mask == 1 -> {
            drawFilledStroked(hairCapPath(40f, 48f, 28f, 40f), hair, INK, 2f)
            val mask = Path().apply {
                moveTo(42f, 50f)
                quadraticTo(64f, 44f, 86f, 50f)
                lineTo(84f, 61f)
                quadraticTo(64f, 57f, 44f, 61f)
                close()
            }
            drawFilledStroked(mask, Color(a.main), INK, 2f)
        }
        else -> drawFilledStroked(hairCapPath(40f, 48f, 26f, 38f), hair, INK, 2f)
    }
}

private fun DrawScope.drawHeroEyes(a: HeroAppearance) {
    val acc = Color(a.acc)
    when {
        a.family == "scifi" -> drawRoundRect(acc, Offset(50f, 52f), Size(28f, 4f), CornerRadius(2f))
        a.family == "vilains" || a.mask == 1 -> {
            drawCircle(acc, radius = 3.4f, center = Offset(54f, 56f))
            drawCircle(acc, radius = 3.4f, center = Offset(74f, 56f))
        }
        else -> {
            drawCircle(INK, radius = 3.2f, center = Offset(54f, 56f))
            drawCircle(INK, radius = 3.2f, center = Offset(74f, 56f))
            drawCircle(Color.White, radius = 1.1f, center = Offset(55f, 55f))
            drawCircle(Color.White, radius = 1.1f, center = Offset(75f, 55f))
        }
    }
}

private fun DrawScope.drawHeroSmile() {
    val mouth = Path().apply {
        moveTo(56f, 70f)
        quadraticTo(64f, 75f, 72f, 70f)
    }
    drawPath(mouth, INK, style = Stroke(2.4f, cap = StrokeCap.Round))
}

private fun DrawScope.drawFilledStroked(path: Path, fill: Color, stroke: Color, width: Float) {
    drawPath(path, fill)
    drawPath(path, stroke, style = Stroke(width))
}

private fun polygonPath(vararg pts: Pair<Float, Float>): Path = Path().apply {
    moveTo(pts.first().first, pts.first().second)
    for (i in 1 until pts.size) lineTo(pts[i].first, pts[i].second)
    close()
}

private fun hairCapPath(inset: Float, y0: Float, topY: Float, lowY: Float): Path = Path().apply {
    val xEnd = HERO_VIEWBOX - inset
    moveTo(inset, y0)
    cubicTo(inset + 2f, topY, xEnd - 2f, topY, xEnd, y0)
    cubicTo(xEnd - 10f, lowY, inset + 10f, lowY, inset, y0)
    close()
}
