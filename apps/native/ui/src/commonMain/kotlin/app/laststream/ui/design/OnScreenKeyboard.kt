package app.laststream.ui.design

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** Touches du clavier à l'écran (ui/searchTv.ts `KEYS`). */
const val TV_KEYS = "abcdefghijklmnopqrstuvwxyz1234567890"

/**
 * Clavier à l'écran de la recherche TV (`.tvs-keys`) : grille de 6 colonnes (lettres puis chiffres), puis Espace, ⌫ et
 * Effacer. Touche choisie : pastille blanche agrandie ×1,06, comme le rail. Facultatifs : « Taper sur mon téléphone »
 * (au-dessus, teinté accent) et « Dicter ou clavier de la TV » (dessous).
 */
@Composable
fun OnScreenKeyboard(
    onChar: (Char) -> Unit,
    onBackspace: () -> Unit,
    onClear: () -> Unit,
    modifier: Modifier = Modifier,
    keys: String = TV_KEYS,
    onPhone: (() -> Unit)? = null,
    onVoice: (() -> Unit)? = null,
    phoneLabel: String = "Taper sur mon téléphone",
    voiceLabel: String = "Dicter ou clavier de la TV",
) {
    val vh = (LocalLsScreen.current?.height ?: 720.dp) / 100f
    val gap = (vh * 0.8f).coerceIn(5.dp, 8.dp)
    Column(modifier, verticalArrangement = Arrangement.spacedBy((vh * 2f).coerceIn(12.dp, 18.dp))) {
        if (onPhone != null) KeyPill(LsIcons.Phone, phoneLabel, accent = true, onClick = onPhone)
        BoxWithConstraints {
        // Touches larges de la hauteur d'une touche carrée (même grille que le web).
        val keySize = (maxWidth - gap * 5) / 6
        Column(verticalArrangement = Arrangement.spacedBy(gap)) {
            keys.chunked(6).forEach { line ->
                Row(horizontalArrangement = Arrangement.spacedBy(gap)) {
                    line.forEach { c -> KeyCap(c.toString(), Modifier.weight(1f).aspectRatio(1f), letter = true) { onChar(c) } }
                    repeat(6 - line.length) { Box(Modifier.weight(1f)) }
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(gap)) {
                val h = Modifier.height(keySize)
                KeyCap("Espace", Modifier.weight(3f).then(h)) { onChar(' ') }
                KeyCap("⌫", Modifier.weight(1f).then(h), label = "Effacer la dernière lettre") { onBackspace() }
                KeyCap("Effacer", Modifier.weight(2f).then(h)) { onClear() }
            }
        }
        }
        if (onVoice != null) KeyPill(LsIcons.Mic, voiceLabel, accent = false, onClick = onVoice)
    }
}


@Composable
private fun KeyCap(text: String, modifier: Modifier, letter: Boolean = false, label: String? = null, onClick: () -> Unit) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val perf = LocalLsPerf.current
    val vh = (LocalLsScreen.current?.height ?: 720.dp) / 100f
    val i = rememberLsInteraction()
    val chosen = i.state.ringVisible || (i.state.focused && LocalInputMode.current.isTouch)
    val spec = LsMotion.tween<Color>(150, LsEasing.Standard, reduced = perf.reducedMotion)
    val bg by animateColorAsState(if (chosen) colors.textHi else if (i.state.hoverVisible) colors.surface2 else colors.surface, spec, label = "keyBg")
    val fg by animateColorAsState(if (chosen) colors.bg else if (letter) colors.text else colors.soft, spec, label = "keyFg")
    val scale by animateFloatAsState(if (chosen) 1.06f else 1f, LsMotion.tween(150, LsEasing.Standard, reduced = perf.reducedMotion), label = "keyScale")
    val style = if (letter) {
        type.key.copy(fontSize = (vh.value * 2.6f).coerceIn(17f, 26f).sp)
    } else {
        type.button.copy(fontSize = (vh.value * 2.1f).coerceIn(14f, 20f).sp, fontWeight = FontWeight.SemiBold)
    }
    Box(
        modifier
            .graphicsLayer { scaleX = scale; scaleY = scale }
            .clip(RoundedCornerShape(10.dp))
            .background(bg)
            .lsClickable(i, onClick, label = label ?: text),
        contentAlignment = Alignment.Center,
    ) {
        LsText(text, style = style, color = fg, maxLines = 1, uppercase = letter)
    }
}

/** Bouton en pastille de la colonne de recherche (`.tvs-voice`, `.tvs-phone`). */
@Composable
private fun KeyPill(icon: ImageVector, text: String, accent: Boolean, onClick: () -> Unit) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val vh = (LocalLsScreen.current?.height ?: 720.dp) / 100f
    val i = rememberLsInteraction()
    val chosen = i.state.ringVisible
    val bg by animateColorAsState(if (chosen) colors.textHi else if (i.state.hoverVisible) colors.surface2 else Color.Transparent, label = "pillBg")
    val fg = if (chosen) colors.bg else if (accent) colors.textHi else colors.soft
    val scale by animateFloatAsState(if (chosen) 1.06f else 1f, label = "pillScale")
    val shape = RoundedCornerShape(50)
    Row(
        Modifier
            .fillMaxWidth()
            .graphicsLayer { scaleX = scale; scaleY = scale }
            .clip(shape)
            .background(bg)
            .border(1.dp, if (chosen) Color.Transparent else if (accent) colors.accent else colors.line2, shape)
            .lsClickable(i, onClick, label = text)
            .heightIn(min = (vh * 6.6f).coerceIn(44.dp, 58.dp))
            .padding(horizontal = 18.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.CenterHorizontally),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        LsIcon(icon, tint = fg, size = 20.dp)
        LsText(text, style = type.button.copy(fontSize = (vh.value * 2.1f).coerceIn(14f, 19f).sp, fontWeight = FontWeight.SemiBold), color = fg, maxLines = 1)
    }
}

/**
 * Champ de recherche (`.search-bar`) : pastille sombre, loupe, bord accent et halo au focus. En TV le champ est en lecture
 * seule et hors du parcours de la télécommande (le clavier à l'écran tape dedans : `state.edit { append(c) }`) et plus haut.
 */
@Composable
fun LsSearchField(
    state: TextFieldState,
    modifier: Modifier = Modifier,
    placeholder: String = "Titres, personnes, genres",
    readOnly: Boolean = LocalLsMetrics.current.isTv,
) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val metrics = LocalLsMetrics.current
    val vh = (LocalLsScreen.current?.height ?: 720.dp) / 100f
    var focused by remember { mutableStateOf(false) }
    val tall = metrics.isTv
    val glow = focused && !readOnly
    val border by animateColorAsState(if (glow) colors.accent else colors.line2, label = "searchBorder")
    val halo by animateFloatAsState(if (glow) 1f else 0f, label = "searchHalo")
    val shape = RoundedCornerShape(50)
    val fieldBg = Color(0xFF1F1B2A)
    val textStyle = type.body15.copy(
        color = colors.text,
        fontSize = if (tall) (vh.value * 2.6f).coerceIn(18f, 26f).sp else 15.sp,
        fontWeight = if (tall) FontWeight.SemiBold else FontWeight.Medium,
    )
    Row(
        modifier
            .fillMaxWidth()
            .height(if (tall) (vh * 8f).coerceIn(52.dp, 68.dp) else 44.dp)
            .ring(RingStyle(colors.accent.copy(alpha = 0.55f), 3.dp, 1.5.dp), 999.dp) { halo }
            .clip(shape)
            .background(if (colors.isLight) colors.surface else fieldBg)
            .border(1.dp, border, shape)
            .padding(start = if (tall) 18.dp else 14.dp, end = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        LsIcon(LsIcons.Search, tint = colors.dim, size = if (tall) 22.dp else 18.dp)
        Box(Modifier.weight(1f).fillMaxSize(), contentAlignment = Alignment.CenterStart) {
            if (state.text.isEmpty()) LsText(placeholder, style = textStyle, color = colors.dim, maxLines = 1)
            BasicTextField(
                state = state,
                readOnly = readOnly,
                lineLimits = TextFieldLineLimits.SingleLine,
                textStyle = textStyle,
                cursorBrush = SolidColor(colors.accent),
                modifier = Modifier.navLeaf(!readOnly).fillMaxWidth().focusProperties { canFocus = !readOnly }.onFocusChanged { focused = it.isFocused },
            )
        }
    }
}
