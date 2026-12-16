package app.laststream.ui.screens.insights

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsText

/** Part de [value] dans [max] (0..1), au moins un trait visible pour une valeur non nulle. */
fun barShare(value: Int, max: Int): Float = if (max <= 0 || value <= 0) 0f else (value.toFloat() / max).coerceIn(0.04f, 1f)

/** Heures entières d'une durée en minutes (arrondi). */
fun hoursOf(minutes: Int): Int = (minutes + 30) / 60

/** Chiffre clé (`.st-tile`) : grand nombre, légende. */
@Composable
fun StatTile(value: String, label: String, modifier: Modifier = Modifier) {
    val colors = LocalLsColors.current
    val shape = RoundedCornerShape(14.dp)
    Column(modifier.clip(shape).background(colors.surface).border(1.dp, colors.line, shape).padding(20.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        LsText(value, style = LocalLsType.current.pageTitle.copy(fontSize = 34.sp), maxLines = 1)
        LsText(label, style = LocalLsType.current.bodySmall, color = colors.muted, maxLines = 2)
    }
}

/** Barres horizontales libellées (`.st-bars`) : genres, décennies, personnes. */
@Composable
fun HBars(items: List<Pair<String, Int>>, modifier: Modifier = Modifier, valueText: (Int) -> String = { "${hoursOf(it)} h" }) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val max = items.maxOfOrNull { it.second } ?: 0
    Column(modifier, verticalArrangement = Arrangement.spacedBy(10.dp)) {
        items.forEach { (label, v) ->
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                LsText(label, Modifier.width(160.dp), style = type.bodySmall, maxLines = 1)
                Box(Modifier.weight(1f).height(10.dp).clip(RoundedCornerShape(5.dp)).background(colors.surface2)) {
                    Box(Modifier.fillMaxWidth(barShare(v, max)).fillMaxHeight().clip(RoundedCornerShape(5.dp)).background(colors.accent))
                }
                LsText(valueText(v), Modifier.width(64.dp), style = type.cardMeta, color = colors.muted, maxLines = 1)
            }
        }
    }
}

/** Colonnes (`.st-months`) : rythme sur 12 mois, jours de la semaine. */
@Composable
fun VBars(items: List<Pair<String, Int>>, modifier: Modifier = Modifier, height: Int = 140) {
    val colors = LocalLsColors.current
    val max = items.maxOfOrNull { it.second } ?: 0
    Row(modifier.fillMaxWidth().height(height.dp + 24.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Bottom) {
        items.forEach { (label, v) ->
            Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Box(Modifier.fillMaxWidth().height((height * barShare(v, max)).dp).clip(RoundedCornerShape(topStart = 6.dp, topEnd = 6.dp)).background(colors.accent))
                LsText(label, style = LocalLsType.current.cardMeta, color = colors.muted, maxLines = 1)
            }
        }
    }
}
