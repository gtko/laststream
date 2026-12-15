package app.laststream.ui.design

import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.isSpecified
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow

/**
 * Texte du design system (fondation seule, sans Material). Couleur : [color] si donnée, sinon celle du style, sinon
 * `--text`. `maxLines = 1` + ellipse reproduit `white-space: nowrap; text-overflow: ellipsis` du web.
 */
@Composable
fun LsText(
    text: String,
    modifier: Modifier = Modifier,
    style: TextStyle = LocalLsTextStyle.current,
    color: Color = Color.Unspecified,
    maxLines: Int = Int.MAX_VALUE,
    align: TextAlign? = null,
    uppercase: Boolean = false,
) {
    val c = when {
        color.isSpecified -> color
        style.color.isSpecified -> style.color
        else -> LocalLsColors.current.text
    }
    BasicText(
        text = if (uppercase) text.uppercase() else text,
        modifier = modifier,
        style = style.copy(color = c, textAlign = align ?: style.textAlign),
        maxLines = maxLines,
        overflow = if (maxLines == Int.MAX_VALUE) TextOverflow.Clip else TextOverflow.Ellipsis,
        softWrap = maxLines != 1,
    )
}

@Composable
fun LsText(
    text: AnnotatedString,
    modifier: Modifier = Modifier,
    style: TextStyle = LocalLsTextStyle.current,
    color: Color = Color.Unspecified,
    maxLines: Int = Int.MAX_VALUE,
) {
    val c = if (color.isSpecified) color else if (style.color.isSpecified) style.color else LocalLsColors.current.text
    BasicText(
        text = text,
        modifier = modifier,
        style = style.copy(color = c),
        maxLines = maxLines,
        overflow = if (maxLines == Int.MAX_VALUE) TextOverflow.Clip else TextOverflow.Ellipsis,
        softWrap = maxLines != 1,
    )
}
