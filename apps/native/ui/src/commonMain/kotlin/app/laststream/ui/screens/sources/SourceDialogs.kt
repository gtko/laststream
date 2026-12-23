package app.laststream.ui.screens.sources

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.SourceCatalogText
import app.laststream.core.i18n.SourcesText
import app.laststream.core.model.AppPlatform
import app.laststream.core.model.CatalogItem
import app.laststream.core.model.CatalogState
import app.laststream.core.model.EntryAction
import app.laststream.core.model.SourceCatalog
import app.laststream.core.model.SourceEntry
import app.laststream.core.repo.SourceListRepository
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsDialog
import app.laststream.ui.design.LsMetrics
import app.laststream.ui.design.LsText
import app.laststream.ui.design.lsClickable
import app.laststream.ui.design.rememberLsInteraction
import app.laststream.ui.design.ring
import app.laststream.ui.design.LsRings
import app.laststream.ui.nav.LocalAppGraph

/** Plateforme de l'app d'après l'écran (TV, téléphone, ordinateur). */
internal fun platformOf(metrics: LsMetrics): AppPlatform = when {
    metrics.isTv -> AppPlatform.Tv
    metrics.isMobile -> AppPlatform.Phone
    else -> AppPlatform.Desktop
}

/** Fenêtres de la page Sources : actions d'une ligne, « Que veux-tu ajouter ? », connexion, catalogue, config et télécommande. */
@Composable
internal fun SourcesDialogs(dialog: SourcesDialog?, entries: List<SourceEntry>, reorder: ReorderState, set: (SourcesDialog?) -> Unit) {
    val actions = dialog as? SourcesDialog.Actions
    val entry = actions?.let { a -> entries.firstOrNull { it.key == a.key } }
    LsDialog(entry != null, { set(null) }, title = entry?.name, maxWidth = 420.dp) {
        if (entry != null) {
            ActionsBody(
                entry = entry,
                entries = entries,
                reorder = reorder,
                onRename = { set(SourcesDialog.Rename(entry.key)) },
                onConfigure = { set(SourcesDialog.ConfigureAddon(entry.key)) },
                close = { set(null) },
            )
        }
    }
    val rename = dialog as? SourcesDialog.Rename
    val renameEntry = rename?.let { r -> entries.firstOrNull { it.key == r.key } }
    LsDialog(renameEntry != null, { set(null) }, title = SourcesText.current.rename, maxWidth = 460.dp) {
        if (renameEntry != null) RenameConnect(renameEntry, reorder) { set(null) }
    }
    LsDialog(dialog == SourcesDialog.Add, { set(null) }, title = SourcesText.current.whatToAdd, maxWidth = 720.dp) {
        AddCatalogBody { set(SourcesDialog.Connect(it)) }
    }
    LsDialog(dialog == SourcesDialog.AddonCatalog, { set(null) }, title = null, maxWidth = 720.dp) {
        AddonCatalogScreen(onClose = { set(null) })
    }
    PhoneRemoteDialog(open = dialog == SourcesDialog.PhoneRemote, onDismiss = { set(null) })
    val configTarget = (dialog as? SourcesDialog.ConfigureAddon)?.let { c ->
        entries.firstOrNull { it.key == c.key } as? SourceEntry.Addon
    }
    val repo = LocalAppGraph.current.sourceList
    AddonConfigDialog(
        open = configTarget != null,
        addonName = configTarget?.name.orEmpty(),
        manifestUrl = configTarget?.addon?.url.orEmpty(),
        configureUrl = configTarget?.let(SourcesLogic::configureUrl),
        onApply = { link -> repo.addAddon(link) },
        onHealthCheck = { AddonConfigLogic.healthOf(repo.probeAddon(it)) },
        onDismiss = { set(null) },
    )
    val connect = dialog as? SourcesDialog.Connect
    LsDialog(connect != null, { set(null) }, title = connect?.let { SourceCatalogText.name(it.id, SourcesText.current.en) }, maxWidth = 520.dp) {
        if (connect != null) ConnectBody(connect.id, reorder) { set(null) }
    }
}

/** Menu d'une ligne (`.ep-menu` du web, fenêtre en TV) : activer, configurer, renommer, déplacer, catalogues, retirer. */
@Composable
private fun ActionsBody(
    entry: SourceEntry,
    entries: List<SourceEntry>,
    reorder: ReorderState,
    onRename: () -> Unit,
    onConfigure: () -> Unit,
    close: () -> Unit,
) {
    val t = SourcesText.current
    val repo = LocalAppGraph.current.sourceList
    val index = entries.indexOf(entry)
    LsText(SourcesLogic.statusLabel(SourcesLogic.status(entry), t), style = Ls.type.meta.copy(fontSize = 13.sp), color = Ls.colors.dim)
    for (action in SourcesLogic.actions(entry, index, entries.size, Ls.metrics.isTv)) {
        LsButton(actionLabel(action, entry, t), {
            when (action) {
                RowAction.Rename -> onRename()
                RowAction.Configure -> onConfigure()
                else -> {
                    close()
                    perform(action, entry, entries, reorder, repo)
                }
            }
        }, Modifier.fillMaxWidth(), kind = if (action == RowAction.Remove) LsButtonKind.Outline else LsButtonKind.Ghost)
    }
}

private fun actionLabel(action: RowAction, entry: SourceEntry, t: SourcesText): String = when (action) {
    RowAction.Toggle -> if (entry.enabled) t.disable else t.enable
    RowAction.Rename -> t.rename
    RowAction.Move -> t.move
    RowAction.MoveUp -> t.moveUp
    RowAction.MoveDown -> t.moveDown
    RowAction.Configure -> t.configure
    RowAction.HomeCatalogs -> if ((entry as? SourceEntry.Addon)?.onHome == true) "✓ " + t.showOnHome else t.showOnHome
    RowAction.Remove -> t.remove
}

private fun perform(action: RowAction, entry: SourceEntry, entries: List<SourceEntry>, reorder: ReorderState, repo: SourceListRepository) {
    val index = entries.indexOf(entry)
    val onHome = (entry as? SourceEntry.Addon)?.onHome == true
    when (action) {
        RowAction.Toggle -> reorder.run { repo.apply(entry.key, EntryAction.Enable(!entry.enabled)) }
        RowAction.Move -> reorder.grabbed = entry.key
        RowAction.MoveUp -> reorder.move(entries, entry.key, index - 1)
        RowAction.MoveDown -> reorder.move(entries, entry.key, index + 1)
        RowAction.HomeCatalogs -> reorder.run { repo.apply(entry.key, EntryAction.HomeCatalogs(!onHome)) }
        RowAction.Remove -> reorder.run { repo.apply(entry.key, EntryAction.Remove) }
        RowAction.Configure, RowAction.Rename -> Unit
    }
}

/** « Que veux-tu ajouter ? » (ui/sourceCatalog.ts) : recherche, puis une grille par catégorie. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun AddCatalogBody(onPick: (String) -> Unit) {
    val t = SourcesText.current
    val query = rememberTextFieldState()
    val all = SourceCatalog.forPlatform(platformOf(Ls.metrics))
    val shown = SourceCatalog.filter(all, query.text.toString()) { SourceCatalogText.name(it, t.en) }
    SourceField(t.searchCatalog, query)
    Column(Modifier.heightIn(max = 460.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        for (cat in shown) {
            LsText(SourceCatalogText.category(cat.id, t.en), style = Ls.type.cardTitle.copy(fontSize = 15.sp, fontWeight = FontWeight.Bold), color = Ls.colors.soft)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                for (item in cat.items) CatalogTile(item) { onPick(item.id) }
            }
        }
    }
}

/** Tuile du catalogue : nom, description ; « Bientôt » ou motif d'indisponibilité, sans être cachée. */
@Composable
private fun CatalogTile(item: CatalogItem, onPick: () -> Unit) {
    val t = SourcesText.current
    val colors = Ls.colors
    val i = rememberLsInteraction()
    val ready = item.state == CatalogState.Ready
    val shape = RoundedCornerShape(12.dp)
    Column(
        Modifier.widthIn(min = 200.dp, max = 260.dp)
            .ring(LsRings.control(), 12.dp) { if (i.state.ringVisible) 1f else 0f }
            .clip(shape).background(if (i.state.hoverVisible || i.state.ringVisible) colors.surface2 else colors.surface)
            .border(1.dp, colors.line2, shape)
            .lsClickable(i, onPick, enabled = ready, label = SourceCatalogText.name(item.id, t.en))
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) { CatalogTileText(item) }
}

@Composable
private fun CatalogTileText(item: CatalogItem) {
    val t = SourcesText.current
    val colors = Ls.colors
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        LsText(SourceCatalogText.name(item.id, t.en), Modifier.weight(1f, fill = false), style = Ls.type.body15.copy(fontSize = 15.sp, fontWeight = FontWeight.Bold), maxLines = 1)
        SourcesLogic.tileBadge(item.state, t)?.let { LsText(it, style = Ls.type.meta.copy(fontSize = 11.sp), color = colors.dim, maxLines = 1) }
    }
    val note = SourcesLogic.tileNote(item, t.en)
    if (note.isNotBlank()) LsText(note, style = Ls.type.meta.copy(fontSize = 12.5.sp), color = colors.muted, maxLines = 3)
}

@Composable
private fun ConnectBody(id: String, reorder: ReorderState, close: () -> Unit) {
    when (id) {
        "plex" -> PlexConnect(reorder, close)
        "jellyfin", "emby" -> ServerConnect(id, reorder, close)
        "realdebrid", "alldebrid", "torbox", "premiumize" -> DebridConnect(id, reorder, close)
        "m3u" -> IptvConnect(reorder, close)
        "link" -> LinkConnect(close)
        else -> AddonConnect(reorder, close)
    }
}

@Composable
internal fun Lead(text: String) {
    LsText(text, Modifier.fillMaxWidth().padding(bottom = 2.dp), style = Ls.type.bodySmall.copy(fontSize = 14.sp), color = Ls.colors.muted)
}
