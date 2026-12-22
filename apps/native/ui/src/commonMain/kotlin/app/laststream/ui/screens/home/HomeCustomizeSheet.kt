package app.laststream.ui.screens.home

import app.laststream.ui.design.navLeaf
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.Strings
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsChip
import app.laststream.ui.design.LsDialog
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsText

/**
 * Barre de filtres rapides de l'accueil (Tout / Films / Séries / Dispo hors-ligne) + bouton « Personnaliser ».
 * Placée discrètement sous la une, sans déclencher de recomposition des rangées à la navigation horizontale.
 */
@Composable
fun HomeQuickFilterBar(
    active: HomeQuickFilter,
    onSelect: (HomeQuickFilter) -> Unit,
    showCustomize: Boolean,
    onOpenCustomize: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val metrics = LocalLsMetrics.current
    val en = Strings.current.code == "en"
    Row(
        modifier
            .fillMaxWidth()
            .horizontalScroll(rememberScrollState())
            .padding(horizontal = metrics.gutter),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        HomeQuickFilter.entries.forEach { filter ->
            LsChip(
                text = quickFilterLabel(filter, en),
                selected = active == filter,
                onClick = { onSelect(filter) },
            )
        }
        if (showCustomize) {
            LsChip(
                text = if (en) "Customize" else "Personnaliser",
                selected = false,
                onClick = onOpenCustomize,
                icon = LsIcons.Pencil,
            )
        }
    }
}

internal fun quickFilterLabel(filter: HomeQuickFilter, en: Boolean): String = when (filter) {
    HomeQuickFilter.All -> if (en) "All" else "Tout"
    HomeQuickFilter.Movies -> if (en) "Movies" else "Films"
    HomeQuickFilter.Series -> if (en) "Series" else "Séries"
    HomeQuickFilter.Offline -> if (en) "Offline" else "Dispo hors-ligne"
}

internal fun customRowKindLabel(kind: CustomRowKind, en: Boolean): String = when (kind) {
    CustomRowKind.Genre -> if (en) "Genre" else "Genre"
    CustomRowKind.Service -> if (en) "Service" else "Service"
    CustomRowKind.Keyword -> if (en) "Keyword" else "Mot-clé"
}

/**
 * Feuille de personnalisation de l'accueil (parité `homeEdit.ts` / `homeCustom.ts` / `homeAdd.ts`) :
 * monter/descendre les rangées, masquer/afficher, créer ou supprimer une rangée personnalisée, réinitialiser.
 */
@Composable
fun HomeCustomizeSheet(
    visible: Boolean,
    config: HomeLayoutConfig,
    availableIds: List<String>,
    rowLabels: Map<String, String>,
    onUpdate: (HomeLayoutConfig) -> Unit,
    onDismiss: () -> Unit,
) {
    val en = Strings.current.code == "en"
    LsDialog(
        visible = visible,
        onDismiss = onDismiss,
        title = if (en) "Customize Home" else "Personnaliser l’accueil",
        maxWidth = 640.dp,
    ) {
        val visibleIds = remember(config, availableIds) { HomeLayoutEngine.visibleOrder(config, availableIds) }
        val hiddenIds = remember(config, availableIds) {
            HomeLayoutEngine.fullOrder(config, availableIds).filter { it in config.hidden }
        }
        val customIds = remember(config.customRows) { config.customRows.map { it.id }.toSet() }
        val allLabels = remember(rowLabels, config.customRows) {
            rowLabels + config.customRows.associate { it.id to it.title }
        }

        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            VisibleRowsSection(visibleIds, allLabels, customIds, config, availableIds, onUpdate, en)
            HiddenRowsSection(hiddenIds, allLabels, config, en, onUpdate)
            AddCustomRowSection(config, en, onUpdate)
            CustomizeFooter(en, onReset = { onUpdate(HomeLayoutEngine.reset()) }, onDone = onDismiss)
        }
    }
}

@Composable
private fun VisibleRowsSection(
    visibleIds: List<String>,
    labels: Map<String, String>,
    customIds: Set<String>,
    config: HomeLayoutConfig,
    availableIds: List<String>,
    onUpdate: (HomeLayoutConfig) -> Unit,
    en: Boolean = Strings.current.code == "en",
) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        LsText(if (en) "Visible rows" else "Rangées affichées", style = LocalLsType.current.cardTitle, color = LocalLsColors.current.text)
        visibleIds.forEachIndexed { idx, id ->
            VisibleRowItem(
                label = labels[id] ?: id,
                canUp = idx > 0,
                canDown = idx < visibleIds.lastIndex,
                isCustom = id in customIds,
                en = en,
                onUp = { onUpdate(HomeLayoutEngine.moveRow(config, availableIds, id, -1)) },
                onDown = { onUpdate(HomeLayoutEngine.moveRow(config, availableIds, id, 1)) },
                onHide = { onUpdate(HomeLayoutEngine.setRowHidden(config, id, true)) },
                onDelete = { onUpdate(HomeLayoutEngine.removeCustomRow(config, id)) },
            )
        }
    }
}

@Composable
private fun VisibleRowItem(
    label: String,
    canUp: Boolean,
    canDown: Boolean,
    isCustom: Boolean,
    en: Boolean = false,
    onUp: () -> Unit = {},
    onDown: () -> Unit = {},
    onHide: () -> Unit = {},
    onDelete: () -> Unit = {},
) {
    val colors = LocalLsColors.current
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(colors.bg.copy(alpha = 0.55f))
            .border(1.dp, colors.line, RoundedCornerShape(12.dp))
            .padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        LsText(label, Modifier.weight(1f), style = LocalLsType.current.body15, color = colors.text, maxLines = 1)
        LsButton(if (en) "Up" else "Monter", onUp, kind = LsButtonKind.Ghost, size = LsButtonSize.Small, enabled = canUp)
        LsButton(if (en) "Down" else "Descendre", onDown, kind = LsButtonKind.Ghost, size = LsButtonSize.Small, enabled = canDown)
        LsButton(if (en) "Hide" else "Masquer", onHide, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
        if (isCustom) {
            LsButton(if (en) "Delete" else "Supprimer", onDelete, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
        }
    }
}

@Composable
private fun HiddenRowsSection(
    hiddenIds: List<String>,
    labels: Map<String, String>,
    config: HomeLayoutConfig,
    en: Boolean,
    onUpdate: (HomeLayoutConfig) -> Unit,
) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        LsText(if (en) "Hidden rows" else "Rangées masquées", style = type.cardTitle, color = colors.text)
        if (hiddenIds.isEmpty()) {
            LsText(
                if (en) "No hidden rows." else "Aucune rangée masquée.",
                style = type.cardMeta,
                color = colors.dim,
            )
        } else {
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                hiddenIds.forEach { id ->
                    LsChip(
                        text = labels[id] ?: id,
                        selected = false,
                        onClick = { onUpdate(HomeLayoutEngine.setRowHidden(config, id, false)) },
                        icon = LsIcons.Plus,
                    )
                }
            }
        }
    }
}

@Composable
private fun AddCustomRowSection(
    config: HomeLayoutConfig,
    en: Boolean,
    onUpdate: (HomeLayoutConfig) -> Unit,
) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    var title by remember { mutableStateOf("") }
    var query by remember { mutableStateOf("") }
    var kind by remember { mutableStateOf(CustomRowKind.Genre) }
    val canAdd = title.isNotBlank() && query.isNotBlank() && config.customRows.size < HomeLayoutEngine.MAX_CUSTOM_ROWS

    Column(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(colors.bg.copy(alpha = 0.45f))
            .border(1.dp, colors.line, RoundedCornerShape(14.dp))
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        LsText(if (en) "Add a custom row" else "Ajouter une rangée personnalisée", style = type.cardTitle, color = colors.text)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            CustomRowKind.entries.forEach { k ->
                LsChip(customRowKindLabel(k, en), kind == k, { kind = k })
            }
        }
        CustomizeInputField(title, { title = it }, if (en) "Row title (e.g. Sci-Fi night)" else "Titre de la rangée (ex. Soirée SF)")
        CustomizeInputField(query, { query = it }, if (en) "Genre, service or keyword" else "Genre, service ou mot-clé")
        LsButton(
            if (en) "Add row" else "Ajouter la rangée",
            onClick = {
                onUpdate(HomeLayoutEngine.addCustomRow(config, title, kind, query))
                title = ""
                query = ""
            },
            kind = LsButtonKind.Primary,
            size = LsButtonSize.Small,
            enabled = canAdd,
        )
    }
}

@Composable
private fun CustomizeInputField(value: String, onChange: (String) -> Unit, placeholder: String) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val shape = RoundedCornerShape(10.dp)
    BasicTextField(
        value = value,
        onValueChange = onChange,
        singleLine = true,
        textStyle = type.body15.copy(color = colors.text),
        cursorBrush = SolidColor(colors.accent),
        modifier = Modifier
            .navLeaf()
            .fillMaxWidth()
            .clip(shape)
            .background(colors.surface2)
            .border(1.dp, colors.line2, shape)
            .padding(horizontal = 12.dp, vertical = 10.dp),
        decorationBox = { inner ->
            if (value.isEmpty()) LsText(placeholder, style = type.body15, color = colors.dim, maxLines = 1)
            inner()
        },
    )
}

@Composable
private fun CustomizeFooter(en: Boolean, onReset: () -> Unit, onDone: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().padding(top = 4.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        LsButton(if (en) "Reset" else "Réinitialiser", onReset, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
        LsButton(if (en) "Done" else "Terminé", onDone, kind = LsButtonKind.Primary, size = LsButtonSize.Small)
    }
}
