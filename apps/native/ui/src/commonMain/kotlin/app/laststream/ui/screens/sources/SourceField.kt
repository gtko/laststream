package app.laststream.ui.screens.sources

import app.laststream.ui.design.navLeaf
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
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
import androidx.compose.foundation.text.input.KeyboardActionHandler
import androidx.compose.foundation.text.KeyboardOptions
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
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsText
import app.laststream.ui.design.RingStyle
import app.laststream.ui.design.ring

/**
 * Champ des fenêtres d'ajout (`.set-input` du web) : intitulé, bordure accent et halo au focus, texte masqué pour les
 * mots de passe et les clés.
 */
@Composable
internal fun SourceField(
    label: String,
    state: TextFieldState,
    modifier: Modifier = Modifier,
    placeholder: String? = null,
    secret: Boolean = false,
    focus: FocusRequester = remember { FocusRequester() },
    onDone: () -> Unit = {},
) {
    val colors = Ls.colors
    var focused by remember { mutableStateOf(false) }
    val border by animateColorAsState(if (focused) colors.accent else colors.inputBorder, label = "srcFieldBorder")
    val halo by animateFloatAsState(if (focused) 1f else 0f, label = "srcFieldHalo")
    val shape = RoundedCornerShape(12.dp)
    val textStyle = Ls.type.body15.copy(fontSize = 16.sp, color = colors.text)
    val m = Modifier.fillMaxWidth().focusRequester(focus).onFocusChanged { focused = it.isFocused }
    val options = KeyboardOptions(keyboardType = if (secret) KeyboardType.Password else KeyboardType.Uri, imeAction = ImeAction.Done, autoCorrectEnabled = false)
    Column(modifier, verticalArrangement = Arrangement.spacedBy(7.dp)) {
        LsText(label, style = Ls.type.chip.copy(fontSize = 13.sp), color = colors.soft)
        Box(
            Modifier.fillMaxWidth().height(48.dp)
                .ring(RingStyle(colors.accent.copy(alpha = 0.35f), 3.dp, 1.5.dp), 12.dp) { halo }
                .clip(shape).background(colors.bg).border(1.dp, border, shape).padding(horizontal = 14.dp),
            contentAlignment = Alignment.CenterStart,
        ) {
            if (placeholder != null && state.text.isEmpty()) LsText(placeholder, style = textStyle, color = colors.dim.copy(alpha = 0.8f), maxLines = 1)
            if (secret) {
                BasicSecureTextField(state = state, modifier = m, textStyle = textStyle, cursorBrush = SolidColor(colors.accent), keyboardOptions = options, onKeyboardAction = KeyboardActionHandler { onDone() })
            } else {
                BasicTextField(
                    state = state, modifier = Modifier.navLeaf().then(m), textStyle = textStyle, cursorBrush = SolidColor(colors.accent),
                    lineLimits = TextFieldLineLimits.SingleLine, keyboardOptions = options, onKeyboardAction = KeyboardActionHandler { onDone() },
                )
            }
        }
    }
}
