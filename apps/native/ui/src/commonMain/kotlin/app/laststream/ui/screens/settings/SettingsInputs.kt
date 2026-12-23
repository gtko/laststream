package app.laststream.ui.screens.settings

import app.laststream.ui.design.navLeaf
import androidx.compose.animation.animateColorAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicSecureTextField
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.InputTransformation
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.maxLength
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsRings
import app.laststream.ui.design.LsText
import app.laststream.ui.design.ring

/** Genre de saisie : texte, mot de passe (masqué), code à 4 chiffres (masqué), code couleur. */
enum class FieldKind { Text, Password, Pin, Hex }

/**
 * Champ des réglages (`.set-input`) : libellé au-dessus, 44 dp sur `--bg`, bord `--line2` (accent au focus, `--danger` si
 * fautif), anneau au clavier. [kind] règle le clavier, le masquage et la longueur.
 */
@Composable
internal fun SettingTextField(label: String?, state: TextFieldState, modifier: Modifier = Modifier, kind: FieldKind = FieldKind.Text, invalid: Boolean = false, placeholder: String? = null) {
    val colors = Ls.colors
    var focused by remember { mutableStateOf(false) }
    val border by animateColorAsState(if (invalid) colors.danger else if (focused) colors.accent else colors.line2, label = "setField")
    val shape = RoundedCornerShape(10.dp)
    val style = Ls.type.body15.copy(fontSize = if (Ls.metrics.isTv) 18.sp else 15.sp, color = colors.text)
    Column(modifier, verticalArrangement = Arrangement.spacedBy(7.dp)) {
        if (label != null) LsText(label, style = Ls.type.chip.copy(fontSize = 13.sp), color = colors.soft)
        Box(
            Modifier.fillMaxWidth().height(44.dp)
                .ring(LsRings.control(), 10.dp) { if (focused) 1f else 0f }
                .clip(shape).background(colors.bg).border(1.dp, border, shape)
                .padding(horizontal = 14.dp),
            contentAlignment = Alignment.CenterStart,
        ) {
            if (placeholder != null && state.text.isEmpty()) LsText(placeholder, style = style, color = colors.dim, maxLines = 1)
            FieldInput(state, kind, style, Modifier.fillMaxWidth().onFocusChanged { focused = it.isFocused })
        }
    }
}

/** Saisie elle-même : masquée pour un mot de passe ou un code, sur une ligne sinon. */
@Composable
private fun FieldInput(state: TextFieldState, kind: FieldKind, style: TextStyle, m: Modifier) {
    val limit = InputTransformation.maxLength(maxLengthOf(kind))
    val keyboard = KeyboardOptions(keyboardType = keyboardOf(kind), autoCorrectEnabled = false)
    val cursor = SolidColor(Ls.colors.accent)
    if (kind == FieldKind.Password || kind == FieldKind.Pin) {
        BasicSecureTextField(state = state, modifier = Modifier.navLeaf().then(m), inputTransformation = limit, textStyle = style, cursorBrush = cursor, keyboardOptions = keyboard)
    } else {
        BasicTextField(state = state, modifier = Modifier.navLeaf().then(m), inputTransformation = limit, textStyle = style, cursorBrush = cursor, lineLimits = TextFieldLineLimits.SingleLine, keyboardOptions = keyboard)
    }
}

internal fun maxLengthOf(kind: FieldKind): Int = when (kind) {
    FieldKind.Pin -> 4
    FieldKind.Hex -> 7
    else -> 256
}

internal fun keyboardOf(kind: FieldKind): KeyboardType = when (kind) {
    FieldKind.Pin -> KeyboardType.NumberPassword
    FieldKind.Password -> KeyboardType.Password
    else -> KeyboardType.Ascii
}

/** Message d'état sous un formulaire (`.set-msg`) : erreur en `--danger-text`, sinon atténué. */
@Composable
internal fun SettingMessage(text: String?, error: Boolean = false) {
    if (text.isNullOrBlank()) return
    LsText(text, style = Ls.type.bodySmall.copy(fontSize = 13.5.sp), color = if (error) Ls.colors.dangerText else Ls.colors.dim)
}
