package app.laststream.ui.screens.sources

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.SourcesText
import app.laststream.core.model.EntryAction
import app.laststream.core.model.SourceEntry
import app.laststream.core.repo.SourceListRepository
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsRoundButton
import app.laststream.ui.design.LsText
import app.laststream.ui.design.LsToastHost
import app.laststream.ui.design.LsToastState
import app.laststream.ui.design.rememberToastState
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.screens.settings.LocalSettingsOverlay
import app.laststream.ui.screens.settings.SettingRow
import app.laststream.ui.screens.settings.SettingSwitch
import app.laststream.ui.screens.settings.SettingsCard
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/** Fenêtre ouverte sur la page Sources. */
internal sealed interface SourcesDialog {
    data object Add : SourcesDialog
    data object AddonCatalog : SourcesDialog
    data object PhoneRemote : SourcesDialog
    data class Connect(val id: String) : SourcesDialog
    data class Actions(val key: String) : SourcesDialog
    data class Rename(val key: String) : SourcesDialog
    data class ConfigureAddon(val key: String) : SourcesDialog
}

/**
 * Ordre en cours de modification : ligne prise à la télécommande, ligne glissée à la souris et son décalage, hauteur de
 * chaque ligne (pour savoir où elle tombe). Les déplacements sont enregistrés tout de suite par le dépôt.
 */
internal class ReorderState(private val repo: SourceListRepository, val scope: CoroutineScope, val toast: LsToastState) {
    var grabbed by mutableStateOf<String?>(null)
    var dragging by mutableStateOf<String?>(null)
    var offset by mutableFloatStateOf(0f)
    val heights = mutableStateMapOf<String, Int>()

    fun run(action: suspend () -> Result<Unit>) {
        scope.launch { action().onFailure { toast.show(SourcesText.current.error(it.message)) } }
    }

    fun move(entries: List<SourceEntry>, key: String, to: Int) {
        val t = SourcesText.current
        val target = to.coerceIn(0, entries.lastIndex)
        if (entries.indexOfFirst { it.key == key } == target) return
        val name = entries.firstOrNull { it.key == key }?.name.orEmpty()
        run { repo.apply(key, EntryAction.Move(target)).onSuccess { toast.show(t.moved(name, target + 1, entries.size)) } }
    }

    fun dragEnd(entries: List<SourceEntry>, gap: Int) {
        val key = dragging ?: return
        val from = entries.indexOfFirst { it.key == key }
        val to = SourcesLogic.dropIndex(from, offset, entries.map { heights[it.key] ?: 0 }, gap)
        dragging = null
        offset = 0f
        move(entries, key, to)
    }

    fun handlers(entries: List<SourceEntry>, entry: SourceEntry, gap: Int, openMenu: () -> Unit) = RowHandlers(
        toggle = { on -> run { repo.apply(entry.key, EntryAction.Enable(on)) } },
        menu = openMenu,
        grab = { grabbed = entry.key },
        move = { by -> move(entries, entry.key, entries.indexOfFirst { it.key == entry.key } + by) },
        drop = { grabbed = null },
        drag = { dy -> if (dragging != entry.key) { dragging = entry.key; offset = 0f }; offset += dy },
        dragEnd = { dragEnd(entries, gap) },
    )
}

/**
 * Page Sources unifiée (settings-sources.ts) : une seule liste ordonnée — médiathèque, extensions, débrideur — que la
 * recherche de sources suit de haut en bas ; ajout par « Que veux-tu ajouter ? », actions par ligne, ordre au glisser
 * (souris, tactile) ou à l'OK maintenu (télécommande), option « Seulement ce que je possède », TV et box.
 */
@Composable
fun SourcesScreen() {
    val toast = rememberToastState()
    var dialog by remember { mutableStateOf<SourcesDialog?>(null) }
    val repo = LocalAppGraph.current.sourceList
    val entries by repo.entries.collectAsState()
    val scope = rememberCoroutineScope()
    val reorder = remember(repo) { ReorderState(repo, scope, toast) }
    val metrics = Ls.metrics
    Box(Modifier.fillMaxSize().background(Ls.colors.bg)) {
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState())
                .padding(start = metrics.gutter, end = metrics.gutter, top = if (metrics.isMobile) 12.dp else 96.dp, bottom = 120.dp),
        ) {
            Column(Modifier.widthIn(max = if (metrics.isTv) 900.dp else 760.dp), verticalArrangement = Arrangement.spacedBy(18.dp)) {
                SourcesHeader()
                SourcesPanelContent(repo, entries, reorder, toast) { dialog = it }
            }
        }
        if (!metrics.isTv && !metrics.isMobile) BackButton(Modifier.padding(start = metrics.gutter, top = 22.dp))
        SourcesDialogs(dialog, entries, reorder) { dialog = it }
        LsToastHost(toast, Modifier.align(Alignment.BottomCenter))
    }
}

/** Panneau Sources intégré dans Réglages › Sources (sans en-tête ni défilement propre ; les fenêtres passent par [LocalSettingsOverlay]). */
@Composable
internal fun SourcesPanel() {
    val repo = LocalAppGraph.current.sourceList
    val entries by repo.entries.collectAsState()
    val overlay = LocalSettingsOverlay.current
    val toast = rememberToastState()
    val scope = rememberCoroutineScope()
    val reorder = remember(repo) { ReorderState(repo, scope, toast) }
    var dialog by remember { mutableStateOf<SourcesDialog?>(null) }
    LaunchedEffect(dialog, entries) {
        if (!overlay.attached) return@LaunchedEffect
        val d = dialog
        if (d == null) overlay.closeDialog()
        else overlay.showDialog { SourcesDialogs(d, entries, reorder) { dialog = it } }
    }
    Column(verticalArrangement = Arrangement.spacedBy(18.dp)) {
        LsText(SourcesText.current.lead, style = Ls.type.bodySmall.copy(fontSize = 14.5.sp, lineHeight = 1.45.em), color = Ls.colors.muted)
        SourcesPanelContent(repo, entries, reorder, toast) { dialog = it }
        LsToastHost(toast)
    }
    if (!overlay.attached) SourcesDialogs(dialog, entries, reorder) { dialog = it }
}

@Composable
private fun SourcesPanelContent(
    repo: SourceListRepository,
    entries: List<SourceEntry>,
    reorder: ReorderState,
    toast: LsToastState,
    onDialog: (SourcesDialog) -> Unit,
) {
    val t = SourcesText.current
    var checking by remember { mutableStateOf(false) }
    LaunchedEffect(repo) { repo.refresh() }
    OkHoldWatcher()
    SourcesBar(
        entries = entries,
        checking = checking,
        onCheck = {
            if (checking) return@SourcesBar
            checking = true
            reorder.scope.launch {
                runCatching { repo.refresh() }.onSuccess { toast.show(t.sourcesChecked) }.onFailure { toast.show(t.error(it.message)) }
                checking = false
            }
        },
        onAdd = { onDialog(SourcesDialog.Add) },
    )
    SourceListBody(entries, reorder, onAdd = { onDialog(SourcesDialog.Add) }) { onDialog(SourcesDialog.Actions(it)) }
    SourcesQuickToolsCard(t.en, onAddonCatalog = { onDialog(SourcesDialog.AddonCatalog) }, onPhoneRemote = { onDialog(SourcesDialog.PhoneRemote) })
    MediaServersSection(onChanged = { reorder.scope.launch { repo.refresh() } })
    OwnedOnlyCard(repo)
    SourcesTvSection(repo, toast, onAddIptv = { onDialog(SourcesDialog.Connect("m3u")) })
}

@Composable
private fun SourcesQuickToolsCard(en: Boolean, onAddonCatalog: () -> Unit, onPhoneRemote: () -> Unit) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        LsButton(
            if (en) "Extension catalog" else "Catalogue d’extensions",
            onAddonCatalog,
            kind = LsButtonKind.Ghost,
            size = LsButtonSize.Small,
        )
        LsButton(
            if (en) "Phone remote" else "Télécommande téléphone",
            onPhoneRemote,
            kind = LsButtonKind.Ghost,
            size = LsButtonSize.Small,
        )
    }
}

@Composable
private fun BackButton(modifier: Modifier = Modifier) {
    val nav = LocalNavigator.current
    LsRoundButton(LsIcons.Back, { nav.back() }, app.laststream.core.i18n.Strings.current.back, modifier)
}

@Composable
private fun SourcesHeader() {
    val t = SourcesText.current
    val metrics = Ls.metrics
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (metrics.isMobile) BackButton()
        LsText(t.title, style = Ls.type.pageTitle.copy(fontSize = if (metrics.isMobile) 30.sp else 40.sp, fontWeight = FontWeight.Bold, letterSpacing = (-0.03).em))
        LsText(t.lead, style = Ls.type.bodySmall.copy(fontSize = 15.sp, lineHeight = 1.5.em), color = Ls.colors.muted)
    }
}

/** Barre du haut (`.src-bar`) : résumé, vérification et bouton « Ajouter une source ». */
@Composable
private fun SourcesBar(entries: List<SourceEntry>, checking: Boolean, onCheck: () -> Unit, onAdd: () -> Unit) {
    val t = SourcesText.current
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        LsText(t.summary(entries.size, entries.count { it.enabled }), Modifier.weight(1f), style = Ls.type.bodySmall.copy(fontSize = 14.sp), color = Ls.colors.muted)
        if (entries.isNotEmpty()) LsButton(if (checking) t.statusLoading else t.checkSources, onCheck, kind = LsButtonKind.Ghost, size = LsButtonSize.Small, enabled = !checking)
        LsButton(t.add, onAdd, icon = LsIcons.Plus, size = LsButtonSize.Small)
    }
}

@Composable
private fun SourceListBody(entries: List<SourceEntry>, reorder: ReorderState, onAdd: () -> Unit, onMenu: (String) -> Unit) {
    val t = SourcesText.current
    val tv = Ls.metrics.isTv
    if (entries.isEmpty()) {
        SettingsCard(t.empty, t.emptyHint) {
            LsButton(t.add, onAdd, icon = LsIcons.Plus, size = LsButtonSize.Small)
        }
        return
    }
    val gap = with(androidx.compose.ui.platform.LocalDensity.current) { 8.dp.roundToPx() }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        entries.forEachIndexed { index, entry ->
            key(entry.key) {
                val offset = if (reorder.dragging == entry.key) reorder.offset else 0f
                Box(Modifier.onSizeChanged { reorder.heights[entry.key] = it.height }) {
                    SourceRow(entry, index, reorder.grabbed == entry.key, offset, reorder.handlers(entries, entry, gap) { onMenu(entry.key) })
                }
            }
        }
    }
    val hint = when {
        reorder.grabbed != null -> t.moveHint
        tv -> t.orderHintTv
        else -> t.orderHintMouse
    }
    LsText(hint, style = Ls.type.meta.copy(fontSize = 13.sp), color = Ls.colors.dim)
}

@Composable
private fun OwnedOnlyCard(repo: SourceListRepository) {
    val t = SourcesText.current
    val owned by repo.ownedOnly.collectAsState()
    val scope = rememberCoroutineScope()
    SettingsCard(t.mediaLibrary) {
        SettingRow(t.ownedOnly, t.ownedOnlyHint, first = true) {
            SettingSwitch(owned, t.ownedOnly) { on -> scope.launch { repo.setOwnedOnly(on) } }
        }
    }
}
