package app.laststream.ui.screens.sources

import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import app.laststream.core.model.HomeRow
import app.laststream.core.model.PlaybackPolicy
import app.laststream.core.model.SourceEntry
import app.laststream.core.model.TitleSummary
import app.laststream.ui.nav.LocalAppGraph

/** Rangées de l'accueil complétées par les sources : catalogues d'extension (addonRows.ts), filtre « ce que je possède ». */
object SourcesHome {
    /** Clé des extensions dont les catalogues vont sur l'accueil : les rangées sont relues quand elle change. */
    fun homeKey(entries: List<SourceEntry>): String =
        entries.filterIsInstance<SourceEntry.Addon>().filter { it.enabled && it.onHome }.joinToString("|") { it.key }

    /** Rangées du serveur filtrées, puis celles des extensions (sans doublon d'identifiant), rangées vides retirées. */
    fun merge(server: List<HomeRow>, addons: List<HomeRow>, keep: ((TitleSummary) -> Boolean)?): List<HomeRow> {
        val ids = server.map { it.id }.toSet()
        val all = server + addons.filter { it.id !in ids }
        val filtered = if (keep == null) all else all.map { r -> r.copy(items = r.items.filter(keep)) }
        return filtered.filter { it.items.isNotEmpty() }
    }
}

/** Rangées d'accueil avec les catalogues des extensions et le filtre « Seulement ce que je possède ». */
@Composable
fun withSourceRows(rows: List<HomeRow>): List<HomeRow> {
    val repo = LocalAppGraph.current.sourceList
    val entries by repo.entries.collectAsState()
    val mode by repo.mode.collectAsState()
    val ownedOnly by repo.ownedOnly.collectAsState()
    val owned by repo.owned.collectAsState()
    val key = SourcesHome.homeKey(entries)
    val addonRows by produceState(emptyList<HomeRow>(), key) {
        value = if (key.isEmpty()) emptyList() else runCatching { repo.homeRows() }.getOrDefault(emptyList())
    }
    return remember(rows, addonRows, mode, ownedOnly, owned) { SourcesHome.merge(rows, addonRows, PlaybackPolicy.homeFilter(mode, ownedOnly, owned)) }
}
