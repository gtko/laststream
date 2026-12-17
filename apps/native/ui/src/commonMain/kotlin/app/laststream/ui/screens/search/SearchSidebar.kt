package app.laststream.ui.screens.search

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.clearText
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.Strings
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsIcon
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsSearchField
import app.laststream.ui.design.LsText
import app.laststream.ui.design.OnScreenKeyboard
import app.laststream.ui.design.lsClickable
import app.laststream.ui.design.rememberLsInteraction
import app.laststream.ui.shell.ShellText

private val ClearAccentRed: Color = Color(0xFFE50914)

/** Actions de la colonne de recherche (suggestions en direct et recherches récentes). */
internal data class SearchSidebarActions(
    val suggestions: List<String>,
    val recent: List<String>,
    val onPickSuggestion: (String) -> Unit,
    val onPickRecent: (String) -> Unit,
    val onClearRecent: () -> Unit,
)

/** Colonne gauche bureau (~270 dp) : champ de recherche, suggestions en direct, aide et recherches récentes. */
@Composable
internal fun DesktopSearchSidebar(
    query: TextFieldState,
    entry: FocusRequester,
    actions: SearchSidebarActions,
    modifier: Modifier = Modifier,
) {
    val t = ShellText.current
    val french = Strings.current.code != "en"
    val hint = if (french) {
        "Un titre, une personnalité, une réplique, ou le film décrit avec tes mots."
    } else {
        "A title, a person, a quote, or describe the movie in your own words."
    }

    Column(
        modifier.verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Box(Modifier.focusRequester(entry).focusGroup()) {
            LsSearchField(query, placeholder = t.searchPlaceholder, readOnly = false)
        }
        if (actions.suggestions.isNotEmpty()) {
            LiveSuggestionsList(actions.suggestions, onPick = actions.onPickSuggestion)
        }
        LsText(
            text = hint,
            style = LocalLsType.current.bodySmall.copy(fontSize = 13.sp, lineHeight = 18.sp),
            color = LocalLsColors.current.muted,
        )
        if (actions.recent.isNotEmpty()) {
            RecentSearchesBlock(
                recent = actions.recent,
                french = french,
                onPick = actions.onPickRecent,
                onClear = actions.onClearRecent,
            )
        }
    }
}

/** Colonne gauche TV : champ en lecture seule, suggestions en direct et clavier à l'écran. */
@Composable
internal fun TvSearchSidebar(
    query: TextFieldState,
    entry: FocusRequester,
    suggestions: List<String>,
    onPickSuggestion: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val t = ShellText.current
    Column(modifier, verticalArrangement = Arrangement.spacedBy(14.dp)) {
        LsSearchField(query, placeholder = t.searchPlaceholder, readOnly = true)
        if (suggestions.isNotEmpty()) {
            LiveSuggestionsList(suggestions, onPick = onPickSuggestion)
        }
        OnScreenKeyboard(
            onChar = { c -> query.edit { append(c) } },
            onBackspace = { query.edit { if (length > 0) replace(length - 1, length, "") } },
            onClear = { query.clearText() },
            modifier = Modifier.focusRequester(entry).focusGroup(),
        )
    }
}

@Composable
private fun LiveSuggestionsList(suggestions: List<String>, onPick: (String) -> Unit) {
    val colors = LocalLsColors.current
    val shape = RoundedCornerShape(14.dp)
    Column(
        Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(colors.surface)
            .border(1.dp, colors.line, shape)
            .padding(vertical = 4.dp),
    ) {
        for (title in suggestions) {
            SuggestionRow(title = title, onClick = { onPick(title) })
        }
    }
}

@Composable
private fun SuggestionRow(title: String, onClick: () -> Unit) {
    val colors = LocalLsColors.current
    val interaction = rememberLsInteraction()
    val bg = if (interaction.state.hoverVisible || interaction.state.ringVisible) {
        colors.surface2
    } else {
        Color.Transparent
    }
    Row(
        Modifier
            .fillMaxWidth()
            .background(bg)
            .lsClickable(interaction, onClick, role = Role.Button, label = title)
            .padding(horizontal = 12.dp, vertical = 9.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        LsIcon(LsIcons.Search, tint = colors.muted, size = 15.dp)
        LsText(
            text = title,
            modifier = Modifier.weight(1f),
            style = LocalLsType.current.bodySmall.copy(fontSize = 14.sp, fontWeight = FontWeight.Medium),
            color = colors.text,
            maxLines = 1,
        )
        LsIcon(LsIcons.Chev, tint = colors.dim, size = 14.dp)
    }
}

@Composable
private fun RecentSearchesBlock(
    recent: List<String>,
    french: Boolean,
    onPick: (String) -> Unit,
    onClear: () -> Unit,
) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val clearInteraction = rememberLsInteraction()
    Column(
        Modifier.fillMaxWidth().padding(top = 6.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(
            Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            LsText(
                text = if (french) "Recherches récentes" else "Recent searches",
                style = type.rowTitle.copy(fontSize = 15.sp, fontWeight = FontWeight.SemiBold),
                color = colors.text,
                maxLines = 1,
            )
            val clearLabel = if (french) "Effacer" else "Clear"
            LsText(
                text = clearLabel,
                modifier = Modifier
                    .clip(RoundedCornerShape(6.dp))
                    .lsClickable(clearInteraction, onClear, role = Role.Button, label = clearLabel)
                    .padding(horizontal = 6.dp, vertical = 3.dp),
                style = type.bodySmall.copy(fontSize = 13.sp, fontWeight = FontWeight.SemiBold),
                color = ClearAccentRed,
                maxLines = 1,
            )
        }
        Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            for (item in recent) {
                RecentSearchPill(text = item, onClick = { onPick(item) })
            }
        }
    }
}

@Composable
private fun RecentSearchPill(text: String, onClick: () -> Unit) {
    val colors = LocalLsColors.current
    val interaction = rememberLsInteraction()
    val shape = RoundedCornerShape(50)
    val highlighted = interaction.state.hoverVisible || interaction.state.ringVisible
    val bg = if (highlighted) colors.surface3 else colors.surface2
    val border = if (highlighted) colors.muted else colors.line
    Row(
        Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(bg)
            .border(1.dp, border, shape)
            .lsClickable(interaction, onClick, role = Role.Button, label = text)
            .padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        LsIcon(LsIcons.Clock, tint = colors.dim, size = 15.dp)
        LsText(
            text = text,
            modifier = Modifier.weight(1f),
            style = LocalLsType.current.bodySmall.copy(fontSize = 14.sp, fontWeight = FontWeight.Medium),
            color = colors.text,
            maxLines = 1,
        )
    }
}
