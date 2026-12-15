package app.laststream.ui.screens.auth

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LogoMark
import app.laststream.ui.design.LsDurations
import app.laststream.ui.design.LsEasing
import app.laststream.ui.design.LsIcon
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsInteraction
import app.laststream.ui.design.LsMotion
import app.laststream.ui.design.LsRings
import app.laststream.ui.design.LsText
import app.laststream.ui.design.Wordmark
import app.laststream.ui.design.lsClickable
import app.laststream.ui.design.rememberLsInteraction
import app.laststream.ui.design.ring

/**
 * Fond des écrans de compte (`.auth`) : page `--bg` avec un halo accent de 12 % en haut au centre, contenu centré qui
 * défile si l'écran est trop bas.
 */
@Composable
fun AuthBackdrop(modifier: Modifier = Modifier, glow: Boolean = true, content: @Composable ColumnScope.() -> Unit) {
    val colors = LocalLsColors.current
    val accent = colors.accent
    BoxWithConstraints(
        modifier.fillMaxSize().background(colors.bg).drawBehind {
            if (glow) {
                // radial-gradient(420px 260px at 50% 12%, accent 12 %, transparent 70 %) : ellipse aplatie.
                val c = Offset(size.width / 2f, size.height * 0.12f)
                val r = 420.dp.toPx()
                scale(1f, 260f / 420f, c) {
                    drawCircle(Brush.radialGradient(0f to accent.copy(alpha = 0.12f), 0.7f to Color.Transparent, center = c, radius = r), r, c)
                }
            }
        },
    ) {
        val minH = maxHeight
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).heightIn(min = minH).padding(horizontal = 16.dp, vertical = 32.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
            content = content,
        )
    }
}

/** Carte du formulaire (`.auth-card.auth-panel`) : 440 dp, surface, liseré, arrondi 20 ; à plat sur téléphone. */
@Composable
fun AuthPanel(width: Dp = 440.dp, content: @Composable ColumnScope.() -> Unit) {
    val colors = LocalLsColors.current
    val mobile = LocalLsMetrics.current.isMobile
    val shape = RoundedCornerShape(20.dp)
    Column(
        Modifier
            .widthIn(max = width)
            .fillMaxWidth()
            .then(
                if (mobile) Modifier.padding(top = 8.dp, bottom = 24.dp)
                else Modifier.clip(shape).background(colors.surface).border(1.dp, colors.line2, shape).padding(start = 32.dp, end = 32.dp, top = 36.dp, bottom = 32.dp),
            ),
        verticalArrangement = Arrangement.spacedBy(20.dp),
        content = content,
    )
}

/** Logo et mot « laststream » en 24 (`.auth-brand`). */
@Composable
fun AuthBrand(modifier: Modifier = Modifier) {
    Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        LogoMark(size = 36.dp)
        Wordmark(style = LocalLsType.current.wordmark.copy(fontSize = 24.sp))
    }
}

/** Titre et sous-titre d'une vue (`.auth-head`). */
@Composable
fun AuthHead(title: String, lead: String?) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        LsText(title, style = type.dialogTitle.copy(fontSize = 30.sp, lineHeight = 34.sp), color = colors.text)
        if (lead != null) LsText(lead, style = type.body15.copy(lineHeight = 22.sp), color = colors.dim)
    }
}

/** Message d'erreur (`.auth-msg`) : fond `--danger-bg`, liseré, icône. */
@Composable
fun AuthMessage(text: String) {
    val colors = LocalLsColors.current
    val shape = RoundedCornerShape(12.dp)
    Row(
        Modifier.fillMaxWidth().clip(shape).background(colors.dangerBg).border(1.dp, Color(0x8CFF8F80), shape).padding(horizontal = 14.dp, vertical = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        LsIcon(LsIcons.Info, tint = colors.danger, size = 18.dp)
        LsText(text, style = LocalLsType.current.body15.copy(fontSize = 14.sp, lineHeight = 20.sp), color = colors.dangerText)
    }
}

/** Petite note grise (`.auth-note`). */
@Composable
fun AuthNote(text: String, modifier: Modifier = Modifier) {
    LsText(text, modifier, style = LocalLsType.current.bodySmall.copy(lineHeight = 19.sp), color = LocalLsColors.current.dim)
}

/** Séparateur « ou » (`.auth-sep`). */
@Composable
fun AuthSeparator(text: String) {
    val line = LocalLsColors.current.line2
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        Box(Modifier.weight(1f).height(1.dp).background(line))
        LsText(text, style = LocalLsType.current.chip, color = LocalLsColors.current.dim)
        Box(Modifier.weight(1f).height(1.dp).background(line))
    }
}

/**
 * Grand bouton du formulaire (`.auth-btn`) : 50 dp, arrondi 12, pleine largeur. [primary] : fond accent ; sinon contour
 * accent transparent (`.auth-btn-alt`), teinté au survol.
 */
@Composable
fun AuthButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, primary: Boolean = true, enabled: Boolean = true, i: LsInteraction = rememberLsInteraction()) {
    val colors = LocalLsColors.current
    val metrics = LocalLsMetrics.current
    val hover = i.state.hoverVisible && enabled
    val bg by animateColorAsState(
        when {
            primary -> if (hover || i.state.ringVisible) colors.accentHover else colors.accent
            hover -> colors.accent.copy(alpha = 0.18f)
            else -> Color.Transparent
        },
        LsMotion.tween(LsDurations.HOVER, LsEasing.Standard), label = "authBtn",
    )
    val scale by animateFloatAsState(if (i.state.ringVisible) metrics.buttonGrow else 1f, LsMotion.tween(LsDurations.FAST, LsEasing.Standard), label = "authBtnScale")
    val ring = animateFloatAsState(if (i.state.ringVisible) 1f else 0f, LsMotion.tween(LsDurations.FAST, LsEasing.Standard), label = "authRing")
    val shape = RoundedCornerShape(12.dp)
    Box(
        modifier
            .fillMaxWidth()
            .graphicsLayer { scaleX = scale; scaleY = scale; alpha = if (enabled) 1f else 0.5f }
            .ring(LsRings.control(), 12.dp) { ring.value }
            .clip(shape)
            .background(bg)
            .then(if (primary) Modifier else Modifier.border(1.5.dp, colors.accent, shape))
            .lsClickable(i, onClick, enabled, label = text)
            .heightIn(min = 50.dp)
            .padding(horizontal = 16.dp),
        contentAlignment = Alignment.Center,
    ) {
        LsText(text, style = LocalLsType.current.button.copy(fontSize = 16.sp, fontWeight = FontWeight.Bold), color = if (primary) colors.onAccent else colors.text, maxLines = 2)
    }
}

/** Lien d'action accent (`.auth-back`, `.auth-link`) avec flèche de retour facultative. */
@Composable
fun AuthLink(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, back: Boolean = false, i: LsInteraction = rememberLsInteraction()) {
    val colors = LocalLsColors.current
    val ring = animateFloatAsState(if (i.state.ringVisible) 1f else 0f, label = "linkRing")
    Row(
        modifier
            .ring(LsRings.control(), 8.dp) { ring.value }
            .clip(RoundedCornerShape(8.dp))
            .lsClickable(i, onClick, label = text)
            .heightIn(min = 44.dp)
            .padding(horizontal = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        if (back) LsIcon(LsIcons.Back, tint = colors.accent, size = 18.dp)
        LsText(text, style = LocalLsType.current.pill, color = colors.accent)
    }
}

/** Espace vertical court entre blocs. */
@Composable
fun Gap(h: Dp) = Spacer(Modifier.height(h))
