package app.laststream.ui.screens.settings

import app.laststream.ui.design.editsText
import androidx.compose.animation.animateColorAsState
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.clearText
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsIcon
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsRings
import app.laststream.ui.design.LsText
import app.laststream.ui.design.ring
import app.laststream.ui.screens.detail.tx
import kotlinx.coroutines.delay

/**
 * Recherche dans les Réglages (settingsSearch.ts du web) : le champ du menu cherche un réglage par son libellé ou sa
 * description, quelle que soit la rubrique ; un résultat ouvre sa rubrique (et « Plus de réglages » au besoin) puis amène
 * la ligne à l'écran, mise en évidence un instant.
 */
internal data class SettingEntry(val section: SettingsSection, val label: String, val description: String = "", val more: Boolean = false)

/** Résultats affichés au plus (`MAX_HITS` du web). */
internal const val MAX_SETTING_HITS = 8

private val ACCENTS = mapOf(
    'à' to 'a', 'â' to 'a', 'ä' to 'a', 'á' to 'a', 'ç' to 'c', 'é' to 'e', 'è' to 'e', 'ê' to 'e', 'ë' to 'e',
    'î' to 'i', 'ï' to 'i', 'í' to 'i', 'ô' to 'o', 'ö' to 'o', 'ó' to 'o', 'ù' to 'u', 'û' to 'u', 'ü' to 'u', 'ú' to 'u',
    'ÿ' to 'y', 'ñ' to 'n', '’' to '\'',
)

/** Minuscules sans accents : « Générique » se trouve en tapant « generique ». */
internal fun foldText(s: String): String = s.lowercase().map { ACCENTS[it] ?: it }.joinToString("")

/** Réglages dont le libellé contient tous les mots de [query] d'abord, puis ceux qui les ont dans leur description. */
internal fun searchSettings(query: String, entries: List<SettingEntry>): List<SettingEntry> {
    val words = foldText(query).split(Regex("\\s+")).filter { it.isNotEmpty() }
    if (words.isEmpty()) return emptyList()
    val inLabel = entries.filter { e -> foldText(e.label).let { l -> words.all { it in l } } }
    val inDesc = entries.filter { e -> e !in inLabel && foldText(e.label + " " + e.description).let { t -> words.all { it in t } } }
    return (inLabel + inDesc).take(MAX_SETTING_HITS)
}

/** Ligne à mettre en évidence après un choix dans la recherche. */
@Stable
internal class SettingsHighlight {
    var label: String? by mutableStateOf(null)
        private set
    /** Vrai tant que la ligne cherchée est repliée sous « Plus de réglages ». */
    var expandMore: Boolean by mutableStateOf(false)
        private set

    fun show(entry: SettingEntry) {
        label = entry.label
        expandMore = entry.more
    }

    fun clear(target: String) {
        if (label == target) { label = null; expandMore = false }
    }
}

internal val LocalSettingsHighlight = compositionLocalOf { SettingsHighlight() }

/** Ligne de réglage cible de la recherche : amenée à l'écran puis teintée d'accent 1,6 s. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun Modifier.searchTarget(label: String): Modifier {
    val hl = LocalSettingsHighlight.current
    val requester = remember { BringIntoViewRequester() }
    val lit = hl.label == label
    LaunchedEffect(lit) {
        if (!lit) return@LaunchedEffect
        delay(HIGHLIGHT_SETTLE_MS)
        requester.bringIntoView()
        delay(HIGHLIGHT_MS)
        hl.clear(label)
    }
    val bg by animateColorAsState(if (lit) Ls.colors.accent.copy(alpha = 0.16f) else Color.Transparent, label = "setHit")
    return this.bringIntoViewRequester(requester).background(bg, RoundedCornerShape(10.dp))
}

private const val HIGHLIGHT_SETTLE_MS = 260L
private const val HIGHLIGHT_MS = 1600L

/**
 * Champ « Chercher un réglage » (`.set-find`) au-dessus du menu : tant qu'il contient du texte, les résultats remplacent
 * la liste des rubriques ([nav]). Entrée prend le premier résultat.
 */
@Composable
internal fun SettingsFinder(entries: List<SettingEntry>, mobile: Boolean, onPick: (SettingEntry) -> Unit, nav: @Composable () -> Unit) {
    val state = rememberTextFieldState()
    val query = state.text.toString()
    val hits = remember(query, entries) { searchSettings(query, entries) }
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        FindField(state)
        if (query.isBlank()) { nav(); return@Column }
        if (hits.isEmpty()) {
            LsText(tx("Aucun réglage ne correspond.", "No setting matches."), Modifier.padding(horizontal = 14.dp, vertical = 10.dp), style = Ls.type.body15.copy(fontSize = 14.sp), color = Ls.colors.dim)
        }
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            for (h in hits) {
                SettingsNavItem(h.label, sectionTitle(h.section), false, mobile = mobile, onClick = {
                    state.clearText()
                    onPick(h)
                })
            }
        }
    }
}

@Composable
private fun FindField(state: androidx.compose.foundation.text.input.TextFieldState) {
    val colors = Ls.colors
    var focused by remember { mutableStateOf(false) }
    val style = Ls.type.body15.copy(fontSize = 15.sp, color = colors.text)
    Row(
        Modifier.fillMaxWidth().height(44.dp)
            .ring(LsRings.control(), 12.dp) { if (focused) 1f else 0f }
            .clip(RoundedCornerShape(12.dp)).background(colors.surface)
            .padding(horizontal = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        LsIcon(LsIcons.Search, tint = colors.dim, size = 16.dp)
        Box(Modifier.weight(1f), contentAlignment = Alignment.CenterStart) {
            if (state.text.isEmpty()) LsText(tx("Chercher un réglage", "Search settings"), style = style, color = colors.dim, maxLines = 1)
            BasicTextField(
                state, Modifier.fillMaxWidth().onFocusChanged { focused = it.isFocused }.editsText(),
                textStyle = style, cursorBrush = SolidColor(colors.accent), lineLimits = TextFieldLineLimits.SingleLine,
            )
        }
    }
}
