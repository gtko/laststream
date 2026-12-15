package app.laststream.ui.screens.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsPalettes
import app.laststream.ui.design.LsRings
import app.laststream.ui.design.LsText
import app.laststream.ui.design.lsClickable
import app.laststream.ui.design.rememberLsInteraction
import app.laststream.ui.design.ring
import app.laststream.ui.screens.detail.tx

/**
 * Réglages › Apparence (settings-appearance.ts) : ambiance du profil (cartes des palettes), couleur d'accent (celle de
 * l'ambiance, une autre palette ou « Personnalisé » avec son code couleur).
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun AppearancePage(prefs: AppPreferences) {
    SettingsCard(tx("Thème", "Theme")) {
        SettingRow(tx("Ambiance", "Ambiance"), tx("Fond, textes et couleurs de toute l’application. Chaque profil garde la sienne.", "Background, text and colours of the whole app. Each profile keeps its own."), first = true, stack = true) {
            ThemeGrid(prefs)
        }
        val current = prefs.palette
        current.credit?.let { SettingHint(tx("Palette ${current.name} : $it, licence MIT.", "${current.name} palette: $it, MIT licence.")) }
        SettingRow(tx("Couleur d’accent", "Accent colour"), tx("Celle de l’ambiance, une autre palette, ou compose ta couleur.", "The theme’s own, another one, or make your own colour."), stack = true) {
            AccentChoices(prefs)
        }
    }
    MyThemesCard(prefs)
}

/** Grille des ambiances : 2 colonnes sur téléphone, 4 au-delà. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ThemeGrid(prefs: AppPreferences) {
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val cols = if (maxWidth < 500.dp) 2 else 4
        val w = (maxWidth - 10.dp * (cols - 1)) / cols
        FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            for (p in LsPalettes.all + prefs.customPalettes) {
                val c = remember(p) { LsPalettes.colors(p) }
                val tag = if (CustomPalettes.isCustom(p.id)) tx("Perso", "Custom") else paletteTag(p.credit != null, p.light)
                ThemeCard(p.name, c.bg, c.surface, c.accent, c.text, tag, prefs.paletteId == p.id, { prefs.updatePalette(p.id) }, Modifier.width(w))
            }
        }
    }
}

internal fun paletteTag(credited: Boolean, light: Boolean): String = when {
    credited -> "MIT"
    light -> tx("Clair", "Light")
    else -> tx("Maison", "House")
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun AccentChoices(prefs: AppPreferences) {
    val o = prefs.options
    val themeAccent = Color(prefs.palette.accent)
    FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        for ((id, value) in PrefsMapping.ACCENT_PRESETS) {
            val own = id == "laststream"
            val selected = o.themeId.value == id
            AccentOption(accentName(id), if (own) themeAccent else Color(value), selected) {
                o.themeId.set(id)
                prefs.updateAccent(if (own) null else value)
            }
        }
        val custom = o.themeId.value == PrefsMapping.CUSTOM
        AccentOption(tx("Personnalisé", "Custom"), prefs.accent?.takeIf { custom }?.let { Color(it) } ?: Ls.colors.dim, custom) {
            o.themeId.set(PrefsMapping.CUSTOM)
        }
    }
    if (o.themeId.value == PrefsMapping.CUSTOM) CustomAccent(prefs)
}

/** Panneau « Personnalisé » : code couleur, vérifié (#RRGGBB), appliqué tout de suite à toute l'application. */
@Composable
private fun CustomAccent(prefs: AppPreferences) {
    val field = rememberTextFieldState(prefs.accent?.let(PrefsMapping::hexOf) ?: "#FF5A36")
    var error by remember { mutableStateOf(false) }
    Row(Modifier.padding(top = 14.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.Bottom) {
        Box(Modifier.size(44.dp).clip(RoundedCornerShape(10.dp)).background(prefs.accent?.let { Color(it) } ?: Ls.colors.accent))
        SettingTextField(tx("Code couleur", "Colour code"), field, Modifier.width(160.dp), kind = FieldKind.Hex, invalid = error)
        SettingAction(tx("Appliquer", "Apply"), {
            val v = PrefsMapping.argbOf(field.text.toString())
            error = v == null
            if (v != null) prefs.updateAccent(v)
        })
    }
    if (error) SettingMessage(tx("Écris # puis 6 chiffres ou lettres de A à F, par exemple #FF5A36.", "Type # then 6 digits or letters from A to F, for example #FF5A36."), error = true)
}

private fun accentName(id: String) = when (id) {
    "laststream" -> tx("Du thème", "Theme’s")
    "stremio" -> "Violet"
    "teal" -> "Teal"
    "amber" -> "Amber"
    else -> id
}

@Composable
private fun AccentOption(name: String, color: Color, selected: Boolean, onClick: () -> Unit) {
    val colors = Ls.colors
    val i = rememberLsInteraction()
    val shape = RoundedCornerShape(12.dp)
    Row(
        Modifier
            .ring(LsRings.control(), 12.dp) { if (i.state.ringVisible) 1f else 0f }
            .clip(shape)
            .background(colors.surface)
            .border(if (selected) 2.dp else 1.dp, if (selected) colors.accent else if (i.state.hoverVisible) colors.dim else colors.line2, shape)
            .lsClickable(i, onClick, label = name)
            .height(48.dp)
            .padding(horizontal = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(Modifier.size(14.dp).clip(CircleShape).background(color))
        LsText(name, style = Ls.type.body15.copy(fontSize = 14.sp, fontWeight = FontWeight.Bold), color = colors.text, maxLines = 1)
        RadioDot(selected)
    }
}
