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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.SourcesText
import app.laststream.core.model.EntryAction
import app.laststream.core.model.SourceEntry
import app.laststream.core.repo.SourceListRepository
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsText
import app.laststream.ui.nav.LocalAppGraph
import kotlinx.coroutines.launch

private fun catText(en: Boolean, fr: String, enText: String): String = if (en) enText else fr

/** Catégorie du catalogue d'extensions Stremio. */
enum class AddonCategory(val labelFr: String, val labelEn: String) {
    All("Toutes", "All"),
    Streaming("Streaming", "Streaming"),
    Subtitles("Sous-titres", "Subtitles"),
    Catalogs("Catalogues", "Catalogs"),
    Anime("Animés", "Anime"),
    Metadata("Métadonnées", "Metadata"),
}

/** Tri local du catalogue d'extensions (réf. apps/web/src/ui/addonCatalogPage.ts). */
enum class AddonCatalogSort(val labelFr: String, val labelEn: String) {
    Default("Ordre du catalogue", "Catalog order"),
    Name("Nom (A à Z)", "Name (A–Z)"),
    Category("Catégorie", "Category"),
}

/** Entrée du catalogue d'extensions parcourable et installable en 1 clic. */
data class DirectoryAddon(
    val id: String,
    val name: String,
    val description: String,
    val category: AddonCategory,
    val manifestUrl: String,
    val version: String = "1.0.0",
    val configurable: Boolean = false,
    val types: List<String> = emptyList(),
) {
    val configureUrl: String?
        get() = if (configurable && manifestUrl.endsWith("/manifest.json", ignoreCase = true)) {
            manifestUrl.substringBeforeLast("/manifest.json") + "/configure"
        } else null
}

/** Logique pure du catalogue d'extensions : répertoire, filtrage par catégorie/recherche, tri et détection d'installation. */
object AddonCatalogLogic {
    val DIRECTORY: List<DirectoryAddon> = listOf(
        DirectoryAddon("torrentio", "Torrentio", "Flux communautaires films, séries et animés compatibles débrideur.", AddonCategory.Streaming, "https://torrentio.strem.fun/manifest.json", "0.0.15", true, listOf("Films", "Séries", "Animés")),
        DirectoryAddon("comet", "Comet", "Agrégateur rapide avec prise en charge Real-Debrid, AllDebrid et TorBox.", AddonCategory.Streaming, "https://comet.elfhosted.com/manifest.json", "1.4.0", true, listOf("Films", "Séries")),
        DirectoryAddon("mediafusion", "MediaFusion", "Sources multi-langues, sports et catalogues communautaires.", AddonCategory.Streaming, "https://mediafusion.elfhosted.com/manifest.json", "4.2.0", true, listOf("Films", "Séries", "TV")),
        DirectoryAddon("opensubtitles-v3", "OpenSubtitles v3", "Sous-titres multilingues synchronisés pour films et séries.", AddonCategory.Subtitles, "https://opensubtitles-v3.strem.io/manifest.json", "1.0.0", false, listOf("Films", "Séries")),
        DirectoryAddon("kitsu-anime", "Anime Kitsu", "Catalogue et métadonnées dédiés aux animés japonais et saisonniers.", AddonCategory.Anime, "https://anime-kitsu.strem.fun/manifest.json", "1.2.0", false, listOf("Animés")),
        DirectoryAddon("streaming-catalogs", "Streaming Catalogs", "Tendances Netflix, Prime Video, Disney+, Apple TV+ et HBO Max.", AddonCategory.Catalogs, "https://7a82163c306e-stremio-netflix-catalog-addon.baby-beamup.club/manifest.json", "2.1.0", true, listOf("Films", "Séries")),
        DirectoryAddon("public-domain", "Classiques du domaine public", "Films libres de droits accessibles immédiatement sans configuration.", AddonCategory.Catalogs, "https://publicdomain.strem.fun/manifest.json", "1.0.0", false, listOf("Films")),
        DirectoryAddon("tmdb-meta", "TMDB Métadonnées", "Fiches, distributions et affiches enrichies depuis The Movie Database.", AddonCategory.Metadata, "https://tmdb-addon.strem.fun/manifest.json", "2.3.0", true, listOf("Films", "Séries")),
    )

    fun filter(
        items: List<DirectoryAddon> = DIRECTORY,
        category: AddonCategory = AddonCategory.All,
        query: String = "",
        sort: AddonCatalogSort = AddonCatalogSort.Default,
    ): List<DirectoryAddon> {
        val q = query.trim().lowercase()
        val matched = items.filter { item -> matchesCategory(item, category) && matchesQuery(item, q) }
        return when (sort) {
            AddonCatalogSort.Default -> matched
            AddonCatalogSort.Name -> matched.sortedBy { it.name.lowercase() }
            AddonCatalogSort.Category -> matched.sortedWith(compareBy({ it.category.ordinal }, { it.name.lowercase() }))
        }
    }

    private fun matchesCategory(item: DirectoryAddon, category: AddonCategory): Boolean =
        category == AddonCategory.All || item.category == category

    private fun matchesQuery(item: DirectoryAddon, q: String): Boolean =
        q.isEmpty() || item.name.lowercase().contains(q) || item.description.lowercase().contains(q) || item.types.any { it.lowercase().contains(q) }

    /** Clé de la ligne installée correspondant à [addon], null si non installée. */
    fun installedKey(addon: DirectoryAddon, entries: List<SourceEntry>): String? {
        val host = AddonConfigLogic.hostOf(addon.manifestUrl)
        return entries.filterIsInstance<SourceEntry.Addon>().firstOrNull { entry ->
            entry.addon.url.equals(addon.manifestUrl, ignoreCase = true) ||
                (host.isNotEmpty() && AddonConfigLogic.hostOf(entry.addon.url) == host)
        }?.key
    }

    fun isInstalled(addon: DirectoryAddon, entries: List<SourceEntry>): Boolean = installedKey(addon, entries) != null
}

private data class AddonCatalogActions(
    val onToggleInstall: (DirectoryAddon, String?) -> Unit,
    val onConfigure: (DirectoryAddon) -> Unit,
    val onTest: (DirectoryAddon) -> Unit,
)

/**
 * Catalogue d'extensions parcourable par catégorie et recherche (réf. apps/web/src/ui/addonCatalogPage.ts) :
 * installation/désinstallation en 1 clic, ouverture de la configuration et test de santé.
 */
@Composable
fun AddonCatalogScreen(
    repo: SourceListRepository = LocalAppGraph.current.sourceList,
    items: List<DirectoryAddon> = AddonCatalogLogic.DIRECTORY,
    onHealthCheck: suspend (String) -> AddonHealthResult = { AddonConfigLogic.defaultHealthCheck(it) },
    onClose: (() -> Unit)? = null,
) {
    val en = SourcesText.current.en
    val entries by repo.entries.collectAsState()
    val scope = rememberCoroutineScope()
    val query = rememberTextFieldState()
    var category by remember { mutableStateOf(AddonCategory.All) }
    var sort by remember { mutableStateOf(AddonCatalogSort.Default) }
    var busyId by remember { mutableStateOf<String?>(null) }
    var configTarget by remember { mutableStateOf<DirectoryAddon?>(null) }
    val healthMap = remember { mutableStateMapOf<String, AddonHealthResult>() }
    val visible = AddonCatalogLogic.filter(items, category, query.text.toString(), sort)

    val actions = AddonCatalogActions(
        onToggleInstall = { addon, existingKey ->
            if (busyId == null) {
                busyId = addon.id
                scope.launch {
                    if (existingKey != null) repo.apply(existingKey, EntryAction.Remove) else repo.addAddon(addon.manifestUrl)
                    busyId = null
                }
            }
        },
        onConfigure = { configTarget = it },
        onTest = { addon ->
            healthMap[addon.id] = AddonHealthResult(AddonHealthState.Checking)
            scope.launch { healthMap[addon.id] = onHealthCheck(addon.manifestUrl) }
        },
    )

    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        CatalogHeaderRow(en, onClose)
        SourceField(catText(en, "Rechercher une extension", "Search extensions"), query, placeholder = "Torrentio, OpenSubtitles…")
        CategoryChipsRow(en, category) { category = it }
        SortAndCountRow(en, visible.size, sort) { sort = it }
        AddonCatalogList(en, visible, entries, busyId, healthMap, actions)
    }

    val target = configTarget
    AddonConfigDialog(
        open = target != null,
        addonName = target?.name.orEmpty(),
        manifestUrl = target?.manifestUrl.orEmpty(),
        configureUrl = target?.configureUrl,
        onApply = { link -> repo.addAddon(link) },
        onHealthCheck = onHealthCheck,
        onDismiss = { configTarget = null },
    )
}

@Composable
private fun CatalogHeaderRow(en: Boolean, onClose: (() -> Unit)?) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
        LsText(catText(en, "Catalogue d’extensions", "Extension catalog"), style = Ls.type.sectionTitle.copy(fontSize = 20.sp, fontWeight = FontWeight.Bold))
        if (onClose != null) LsButton(catText(en, "Fermer", "Close"), onClose, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun CategoryChipsRow(en: Boolean, selected: AddonCategory, onSelect: (AddonCategory) -> Unit) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        for (cat in AddonCategory.entries) {
            val kind = if (cat == selected) LsButtonKind.Primary else LsButtonKind.Ghost
            LsButton(catText(en, cat.labelFr, cat.labelEn), { onSelect(cat) }, kind = kind, size = LsButtonSize.Small)
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun SortAndCountRow(en: Boolean, count: Int, sort: AddonCatalogSort, onSort: (AddonCatalogSort) -> Unit) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
        LsText("$count extension(s)", style = Ls.type.meta.copy(fontSize = 13.sp), color = Ls.colors.muted)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            for (s in AddonCatalogSort.entries) {
                val kind = if (s == sort) LsButtonKind.Outline else LsButtonKind.Ghost
                LsButton(catText(en, s.labelFr, s.labelEn), { onSort(s) }, kind = kind, size = LsButtonSize.Small)
            }
        }
    }
}

@Composable
private fun AddonCatalogList(
    en: Boolean,
    visible: List<DirectoryAddon>,
    entries: List<SourceEntry>,
    busyId: String?,
    healthMap: Map<String, AddonHealthResult>,
    actions: AddonCatalogActions,
) {
    if (visible.isEmpty()) {
        LsText(catText(en, "Aucune extension ne correspond à ta recherche.", "No extension matches your search."), style = Ls.type.bodySmall, color = Ls.colors.muted)
        return
    }
    Column(Modifier.heightIn(max = 460.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        for (addon in visible) {
            val existingKey = AddonCatalogLogic.installedKey(addon, entries)
            AddonCatalogCard(en, addon, existingKey != null, busyId == addon.id, healthMap[addon.id], actions, existingKey)
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun AddonCatalogCard(
    en: Boolean,
    addon: DirectoryAddon,
    installed: Boolean,
    busy: Boolean,
    health: AddonHealthResult?,
    actions: AddonCatalogActions,
    existingKey: String? = null,
) {
    val colors = Ls.colors
    val shape = RoundedCornerShape(12.dp)
    val meta = buildMetaLine(addon, en)
    val installLabel = installButtonLabel(en, installed, busy)
    val installKind = if (installed) LsButtonKind.Outline else LsButtonKind.Primary

    Column(
        Modifier.fillMaxWidth().clip(shape).background(colors.surface).border(1.dp, colors.line2, shape).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                LsText(addon.name, style = Ls.type.body15.copy(fontWeight = FontWeight.Bold))
                LsText(meta, style = Ls.type.meta.copy(fontSize = 12.sp), color = colors.dim)
            }
            health?.let { LsText(AddonConfigLogic.healthLabel(it, en), style = Ls.type.meta.copy(fontSize = 12.sp), color = colors.accent) }
        }
        LsText(addon.description, style = Ls.type.bodySmall.copy(fontSize = 13.5.sp), color = colors.muted)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            LsButton(installLabel, { actions.onToggleInstall(addon, existingKey) }, kind = installKind, size = LsButtonSize.Small, enabled = !busy)
            LsButton(catText(en, "Configurer", "Configure"), { actions.onConfigure(addon) }, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
            LsButton(catText(en, "Tester", "Test health"), { actions.onTest(addon) }, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
        }
    }
}

private fun buildMetaLine(addon: DirectoryAddon, en: Boolean): String = buildList {
    add(catText(en, addon.category.labelFr, addon.category.labelEn))
    add("v${addon.version}")
    if (addon.types.isNotEmpty()) add(addon.types.joinToString(", "))
}.joinToString(" · ")

private fun installButtonLabel(en: Boolean, installed: Boolean, busy: Boolean): String = when {
    busy -> catText(en, "En cours…", "Working…")
    installed -> catText(en, "Désinstaller", "Uninstall")
    else -> catText(en, "Installer", "Install")
}
