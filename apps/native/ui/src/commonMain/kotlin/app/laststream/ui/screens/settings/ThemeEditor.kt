package app.laststream.ui.screens.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.input.TextFieldState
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
import androidx.compose.ui.unit.dp
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsPalette
import app.laststream.ui.design.LsPalettes
import app.laststream.ui.screens.detail.tx
import kotlin.math.roundToInt

/** Tiroir ouvert sous « Mes ambiances ». */
internal enum class ThemeDrawer { None, New, Edit, Import, Share }

/**
 * « Mes ambiances » (settingsThemeEditor.ts) : créer ou modifier une ambiance (4 couleurs et la police des titres), la
 * partager par un code « lstheme1. », importer un code, un lien ou le texte d'un fichier .lstheme, ou la supprimer.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun MyThemesCard(prefs: AppPreferences) {
    var drawer by remember { mutableStateOf(ThemeDrawer.None) }
    val current = prefs.palette
    val mine = CustomPalettes.isCustom(current.id)
    SettingsCard(null) {
        SettingRow(
            tx("Mes ambiances", "My themes"),
            tx("Compose ta propre ambiance, ou ajoute celle d’un proche avec son code de partage.", "Make your own theme, or add someone’s with their share code."),
            first = true, stack = true,
        ) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                SettingAction(tx("Créer une ambiance", "Create a theme"), { drawer = ThemeDrawer.New })
                SettingAction(tx("Importer", "Import"), { drawer = ThemeDrawer.Import })
                if (mine) {
                    SettingAction(tx("Modifier", "Edit"), { drawer = ThemeDrawer.Edit })
                    SettingAction(tx("Code de partage", "Share code"), { drawer = ThemeDrawer.Share })
                    SettingAction(tx("Supprimer", "Delete"), { prefs.removeCustomPalette(current.id); drawer = ThemeDrawer.None })
                }
            }
        }
        val close = { drawer = ThemeDrawer.None }
        val save = { p: LsPalette -> prefs.saveCustomPalette(p); drawer = ThemeDrawer.None }
        when (drawer) {
            ThemeDrawer.New -> PaletteEditor(current, isNew = true, onSave = save, onCancel = close)
            ThemeDrawer.Edit -> PaletteEditor(current, isNew = false, onSave = save, onCancel = close)
            ThemeDrawer.Import -> PaletteImporter(onRead = save, onCancel = close)
            ThemeDrawer.Share -> ShareCode(current)
            ThemeDrawer.None -> Unit
        }
    }
}

/** Formulaire de l'éditeur, prérempli avec l'ambiance actuelle ; aperçu en vignette et contraste du texte. */
@Composable
private fun PaletteEditor(base: LsPalette, isNew: Boolean, onSave: (LsPalette) -> Unit, onCancel: () -> Unit) {
    val name = rememberTextFieldState(if (isNew) tx("Mon ambiance", "My theme") else base.name)
    val fields = listOf(base.bg, base.surface, base.text, base.accent).map { rememberTextFieldState(CustomPalettes.hex(it)) }
    var font by remember { mutableStateOf(base.fontTitle ?: "Sora") }
    val draft = draftOf(name, fields, font)
    Column(Modifier.padding(vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        SettingTextField(tx("Nom", "Name"), name)
        ColorFields(fields)
        SettingRow(tx("Police des titres", "Title font"), first = true) {
            SettingSelect(tx("Police des titres", "Title font"), CustomPalettes.TITLE_FONTS.map { it to it }, font) { font = it }
        }
        if (draft != null) {
            val c = remember(draft) { LsPalettes.colors(draft) }
            ThemeCard(draft.name, c.bg, c.surface, c.accent, c.text, tx("Aperçu", "Preview"), selected = false, onClick = {}, modifier = Modifier.width(180.dp))
            SettingMessage(contrastLine(CustomPalettes.textContrast(draft)))
        } else {
            SettingMessage(tx("Écris # puis 6 chiffres ou lettres de A à F, par exemple #FF5A36.", "Type # then 6 digits or letters from A to F, for example #FF5A36."), error = true)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            SettingAction(tx("Enregistrer", "Save"), { draft?.let(onSave) }, kind = LsButtonKind.Primary, enabled = draft != null)
            SettingAction(tx("Annuler", "Cancel"), onCancel)
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ColorFields(fields: List<TextFieldState>) {
    val labels = listOf(tx("Fond", "Background"), tx("Surfaces", "Surfaces"), tx("Texte", "Text"), tx("Accent", "Accent"))
    FlowRow(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        fields.forEachIndexed { i, f ->
            Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                val color = PrefsMapping.argbOf(f.text.toString())?.let { Color(it) } ?: Color.Transparent
                Box(Modifier.size(44.dp).clip(RoundedCornerShape(10.dp)).background(color))
                SettingTextField(labels[i], f, Modifier.width(120.dp), kind = FieldKind.Hex)
            }
        }
    }
}

/** Ambiance décrite par le formulaire (validée comme une ambiance importée), null si une couleur est invalide. */
internal fun draftOf(name: TextFieldState, fields: List<TextFieldState>, font: String): LsPalette? {
    val c = fields.map { it.text.toString().trim() }
    return CustomPalettes.sanitize(name.text.toString(), c[0], c[1], c[2], c[3], font)
}

/** Message de lisibilité (`preview` du web) : le texte est de toute façon ajusté pour rester lisible. */
internal fun contrastLine(ratio: Double): String {
    val v = ((ratio * 10).roundToInt() / 10.0).toString().replace('.', ',')
    return if (ratio >= MIN_TEXT_CONTRAST) tx("Texte bien lisible, contraste $v sur 1.", "Text easy to read, contrast $v to 1.")
    else tx("Texte peu contrasté ($v sur 1) : il sera ajusté pour rester lisible.", "Low text contrast ($v to 1): it will be adjusted to stay readable.")
}

private const val MIN_TEXT_CONTRAST = 4.5

/** Import : code « lstheme1. », lien de partage, ou contenu d'un fichier .lstheme collé. Tout se passe sur l'appareil. */
@Composable
private fun PaletteImporter(onRead: (LsPalette) -> Unit, onCancel: () -> Unit) {
    val code = rememberTextFieldState()
    var error by remember { mutableStateOf(false) }
    Column(Modifier.padding(vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        SettingHint(tx("Code ou lien de partage, ou contenu d’un fichier .lstheme. Seules les couleurs sont gardées, tout se passe sur cet appareil.", "Share code or link, or the content of a .lstheme file. Only the colours are kept, everything happens on this device."))
        SettingTextField(tx("Code, lien ou contenu du fichier", "Code, link or file content"), code, invalid = error)
        if (error) SettingMessage(tx("Aucune couleur exploitable dans ce contenu.", "No usable colour in this content."), error = true)
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            SettingAction(tx("Lire", "Read"), {
                val p = CustomPalettes.decode(code.text.toString())
                error = p == null
                p?.let(onRead)
            }, kind = LsButtonKind.Primary)
            SettingAction(tx("Annuler", "Cancel"), onCancel)
        }
    }
}

/** Code de partage de l'ambiance, à copier (lisible par l'app web et les autres appareils). */
@Composable
private fun ShareCode(p: LsPalette) {
    val code = rememberTextFieldState(CustomPalettes.encode(p))
    Column(Modifier.padding(vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        SettingHint(tx("Copie ce code et envoie-le : « Importer » l’ajoute sur un autre appareil ou dans l’app web.", "Copy this code and send it: “Import” adds it on another device or in the web app."))
        SettingTextField(null, code)
    }
}
