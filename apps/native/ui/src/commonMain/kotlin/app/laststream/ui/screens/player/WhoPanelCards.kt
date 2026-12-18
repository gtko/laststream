package app.laststream.ui.screens.player

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.PlayerTexts
import app.laststream.core.model.CastMember
import app.laststream.core.model.WhoAiActor
import app.laststream.core.model.WhoAiAnswer
import app.laststream.core.model.WhoLogic
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsText
import app.laststream.ui.screens.detail.tx

private val AiCardBg = Color(0xFF16161B)
private val AiTileWideBg = Color(0xFF1C4F27)
private val AiTileBg = Color(0xFF1F5A2C)
private val ReelFade = Color(0xD90C0C10)

/** Bobine de portraits du casting en défilement continu façon roulette (parité `.lp-who-reel` / `.lp-who-reel-strip`). */
@Composable
internal fun WhoScanReel(cast: List<CastMember>) {
    val pics = remember(cast) { cast.filter { !it.photoUrl.isNullOrBlank() }.take(12) }
    if (pics.isEmpty()) return
    val colors = Ls.colors
    val inf = rememberInfiniteTransition(label = "whoReel")
    val reelPos by inf.animateFloat(
        initialValue = 0f,
        targetValue = pics.size.toFloat(),
        animationSpec = infiniteRepeatable(tween(pics.size * 150, easing = LinearEasing), RepeatMode.Restart),
        label = "reelPos",
    )
    val lensY by inf.animateFloat(
        initialValue = 8f,
        targetValue = 130f,
        animationSpec = infiniteRepeatable(tween(1100, easing = FastOutSlowInEasing), RepeatMode.Reverse),
        label = "lensY",
    )
    val idx = reelPos.toInt() % pics.size
    val nextIdx = (idx + 1) % pics.size
    val frac = reelPos - reelPos.toInt()
    val active = pics[if (frac < 0.5f) idx else nextIdx]
    val progress = (reelPos / pics.size.coerceAtLeast(1)).coerceIn(0f, 1f)

    Column(
        Modifier.fillMaxWidth().padding(vertical = 8.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        WhoScanReelWindow(pics[idx], if (pics.size > 1) pics[nextIdx] else null, frac, lensY)
        LsText(active.name, style = Ls.type.cardMeta.copy(fontSize = 13.sp, fontWeight = FontWeight.SemiBold), color = colors.onMedia.copy(alpha = 0.72f), maxLines = 1)
        Box(Modifier.width(140.dp).height(3.dp).clip(RoundedCornerShape(3.dp)).background(colors.onMedia.copy(alpha = 0.12f))) {
            Box(Modifier.fillMaxWidth(progress.coerceAtLeast(0.08f)).height(3.dp).background(colors.accent))
        }
    }
}

@Composable
private fun WhoScanReelWindow(current: CastMember, next: CastMember?, frac: Float, lensY: Float) {
    val colors = Ls.colors
    Box(
        Modifier
            .size(112.dp, 140.dp)
            .clip(RoundedCornerShape(16.dp))
            .background(colors.onMedia.copy(alpha = 0.06f))
            .border(1.dp, colors.onMedia.copy(alpha = 0.12f), RoundedCornerShape(16.dp)),
    ) {
        LsImage(current.photoUrl, current.name, Modifier.fillMaxSize().graphicsLayer { translationY = -frac * size.height })
        if (next != null) {
            LsImage(next.photoUrl, next.name, Modifier.fillMaxSize().graphicsLayer { translationY = (1f - frac) * size.height })
        }
        Box(Modifier.fillMaxWidth().height(34.dp).align(Alignment.TopCenter).background(Brush.verticalGradient(listOf(ReelFade, Color.Transparent))))
        Box(Modifier.fillMaxWidth().height(34.dp).align(Alignment.BottomCenter).background(Brush.verticalGradient(listOf(Color.Transparent, ReelFade))))
        Box(
            Modifier
                .fillMaxWidth()
                .padding(horizontal = 6.dp)
                .offset { IntOffset(0, lensY.dp.roundToPx()) }
                .height(2.dp)
                .clip(RoundedCornerShape(2.dp))
                .background(colors.accent),
        )
    }
}

@Composable
internal fun WhoAiAnswerCard(answer: WhoAiAnswer, onOpenPerson: (String) -> Unit) {
    val p = PlayerTexts.current
    val colors = Ls.colors
    val revealScale = remember(answer) { Animatable(0.92f) }
    val revealAlpha = remember(answer) { Animatable(0f) }
    LaunchedEffect(answer) { revealScale.animateTo(1f, tween(420, easing = FastOutSlowInEasing)) }
    LaunchedEffect(answer) { revealAlpha.animateTo(1f, tween(360, easing = FastOutSlowInEasing)) }
    Column(
        Modifier
            .fillMaxWidth()
            .graphicsLayer { scaleX = revealScale.value; scaleY = revealScale.value; alpha = revealAlpha.value }
            .clip(RoundedCornerShape(18.dp))
            .background(AiCardBg.copy(alpha = 0.96f))
            .border(1.dp, colors.onMedia.copy(alpha = 0.08f), RoundedCornerShape(18.dp))
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        if (answer.intro.isNotBlank()) LsText(answer.intro, style = Ls.type.body15, color = colors.onMedia)
        answer.actor?.let { WhoAiActorHero(it) }
        WhoAiTiles(answer)
        answer.trivia.forEach { line ->
            LsText("• $line", style = Ls.type.bodySmall, color = colors.onMedia.copy(alpha = 0.90f))
        }
        answer.actor?.id?.let { id ->
            LsButton(p.whoActorPage, { onOpenPerson(id.toString()) }, kind = LsButtonKind.Primary, size = LsButtonSize.Small)
        }
        if (answer.model.isNotBlank()) {
            LsText(
                p.whoModelNote.replace("{model}", WhoLogic.formatModelName(answer.model)),
                style = Ls.type.cardMeta.copy(fontSize = 12.sp),
                color = colors.onMedia.copy(alpha = 0.50f),
            )
        }
    }
}

@Composable
private fun WhoAiActorHero(actor: WhoAiActor) {
    val colors = Ls.colors
    val photo = actor.profilePath?.let { "https://image.tmdb.org/t/p/h632$it" }
    Box(
        Modifier
            .fillMaxWidth()
            .height(196.dp)
            .clip(RoundedCornerShape(16.dp))
            .background(Color(0xFF1B1B22)),
    ) {
        LsImage(photo, actor.name, Modifier.fillMaxSize())
        Box(
            Modifier
                .fillMaxSize()
                .background(Brush.verticalGradient(listOf(Color.Transparent, colors.shade.copy(alpha = 0.85f)))),
        )
        Column(
            Modifier.align(Alignment.BottomStart).padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(3.dp),
        ) {
            LsText(actor.name, style = Ls.type.rowTitle.copy(fontSize = 21.sp, fontWeight = FontWeight.ExtraBold), color = colors.onMedia, maxLines = 2)
            if (actor.note.isNotBlank()) {
                LsText(actor.note, style = Ls.type.cardMeta.copy(fontSize = 13.sp), color = colors.onMedia.copy(alpha = 0.85f), maxLines = 2)
            }
        }
    }
}

@Composable
private fun WhoAiTiles(answer: WhoAiAnswer) {
    val p = PlayerTexts.current
    val ch = answer.character?.takeIf { it.name.isNotBlank() }
    if (ch != null) {
        WhoAiTile(title = ch.name, subtitle = ch.note, wide = true)
    }
    val other = answer.otherRole
    val life = answer.actor?.let(::formatActorLife)
    if (other != null || life != null) {
        Row(Modifier.fillMaxWidth().height(IntrinsicSize.Max), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            if (other != null) {
                val title = other.title + (other.year?.let { " ($it)" } ?: "")
                WhoAiTile(title = title, subtitle = p.whoOtherRole, modifier = Modifier.weight(1f).fillMaxHeight())
            }
            if (life != null) {
                WhoAiTile(title = life.first, subtitle = life.second, modifier = Modifier.weight(1f).fillMaxHeight())
            }
        }
    }
}

@Composable
private fun WhoAiTile(title: String, subtitle: String, modifier: Modifier = Modifier, wide: Boolean = false) {
    val colors = Ls.colors
    Column(
        modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(if (wide) AiTileWideBg else AiTileBg)
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp, Alignment.Bottom),
    ) {
        LsText(title, style = Ls.type.cardTitle.copy(fontSize = 16.sp, fontWeight = FontWeight.SemiBold), color = colors.onMedia, maxLines = 2)
        if (subtitle.isNotBlank()) {
            LsText(subtitle, style = Ls.type.cardMeta.copy(fontSize = 13.sp), color = colors.onMedia.copy(alpha = 0.82f), maxLines = 2)
        }
    }
}

internal fun formatActorLife(actor: WhoAiActor): Pair<String, String>? {
    val born = actor.birthday?.take(4)?.takeIf { it.length == 4 && it.all(Char::isDigit) }
    val died = actor.deathday?.take(4)?.takeIf { it.length == 4 && it.all(Char::isDigit) }
    val age = actor.age
    if (born == null && age == null) return null
    val title = when {
        born != null && died != null -> "$born – $died"
        born != null -> tx("Né en $born", "Born $born")
        else -> "$age ${tx("ans", "y/o")}"
    }
    val sub = when {
        died != null && age != null -> tx("Disparu à $age ans", "Passed at $age")
        born != null && age != null -> tx("$age ans", "$age years old")
        else -> ""
    }
    return title to sub
}
