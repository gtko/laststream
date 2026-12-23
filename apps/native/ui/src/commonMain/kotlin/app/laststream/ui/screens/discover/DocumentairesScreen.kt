package app.laststream.ui.screens.discover

import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.Strings
import app.laststream.core.model.DiscoverQuery
import app.laststream.core.model.HomeRow
import app.laststream.core.model.MediaType
import app.laststream.core.model.TitleSummary
import app.laststream.core.repo.DiscoveryRepository
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.browse.CardContextOverlayHost
import app.laststream.ui.screens.browse.PageTitle
import app.laststream.ui.screens.browse.RowMessage
import app.laststream.ui.screens.browse.RowsError
import app.laststream.ui.screens.browse.SkeletonRows
import app.laststream.ui.screens.browse.TitleRow
import app.laststream.ui.screens.browse.cardKey
import app.laststream.ui.screens.browse.riseIn
import app.laststream.ui.screens.detail.CardPreviewOverlayHost
import app.laststream.ui.shell.LocalCatalogCache
import app.laststream.ui.shell.LocalPageInsets
import app.laststream.ui.shell.RestoreFocus
import app.laststream.ui.shell.ShellText
import app.laststream.ui.shell.rememberFocusMemory
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope

private const val GENRE_DOCUMENTARY = 99

private data class DocRowSpec(val id: String, val fr: String, val en: String, val query: DiscoverQuery)

private val DOC_ROWS = listOf(
    DocRowSpec("docs", "Documentaires", "Documentaries", DiscoverQuery(MediaType.Movie, genre = GENRE_DOCUMENTARY)),
    DocRowSpec("docuseries", "Docu-séries", "Docuseries", DiscoverQuery(MediaType.Series, genre = GENRE_DOCUMENTARY)),
    DocRowSpec("docs-recent", "Documentaires récents", "Recent documentaries", DiscoverQuery(MediaType.Movie, genre = GENRE_DOCUMENTARY, sort = "recent")),
    DocRowSpec("docs-fr", "Documentaires français", "French documentaries", DiscoverQuery(MediaType.Movie, genre = GENRE_DOCUMENTARY, country = "FR")),
)

private suspend fun loadOneDocRow(repo: DiscoveryRepository, spec: DocRowSpec, english: Boolean): HomeRow? {
    val items = try {
        repo.discover(spec.query, page = 1)
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        emptyList()
    }
    return if (items.isEmpty()) null else HomeRow(spec.id, if (english) spec.en else spec.fr, items)
}

private suspend fun loadDocumentaryRows(repo: DiscoveryRepository, english: Boolean): List<HomeRow> = coroutineScope {
    DOC_ROWS.map { spec -> async { loadOneDocRow(repo, spec, english) } }.awaitAll().filterNotNull()
}

/**
 * Page Documentaires du menu principal (web : `hubs.ts` / `data/rows.ts` `HUBS.documentaires`) :
 * rangées horizontales Documentaires, Docu-séries, Documentaires récents et Documentaires français.
 */
@Composable
fun DocumentairesScreen() {
    val graph = LocalAppGraph.current
    val nav = LocalNavigator.current
    val english = Strings.current.code == "en"
    val memory = rememberFocusMemory()
    var rows by remember { mutableStateOf<List<HomeRow>?>(null) }
    var failed by remember { mutableStateOf<Throwable?>(null) }
    var attempt by remember { mutableIntStateOf(0) }

    LaunchedEffect(attempt, english) {
        failed = null
        try {
            rows = loadDocumentaryRows(graph.discovery, english)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Throwable) {
            failed = e
        }
    }

    val retry = remember { FocusRequester() }
    RestoreFocus(memory, ready = rows != null || failed != null) {
        if (failed != null) retry
        else rows?.firstOrNull()?.items?.firstOrNull()?.let { memory.requester(cardKey(rows!!.first().id, it)) }
    }
    DocumentairesBody(rows, failed, retry, memory, { nav.go(Route.Detail(it.type, it.id)) }) { attempt++ }
}

@Composable
private fun DocumentairesBody(
    rows: List<HomeRow>?,
    failed: Throwable?,
    retry: FocusRequester,
    memory: app.laststream.ui.shell.FocusMemory,
    onOpen: (TitleSummary) -> Unit,
    onRetry: () -> Unit,
) {
    val t = ShellText.current
    val metrics = LocalLsMetrics.current
    val insets = LocalPageInsets.current
    val appeared = LocalCatalogCache.current.appeared
    CardContextOverlayHost {
        CardPreviewOverlayHost(onOpen = onOpen) {
            LazyColumn(
                Modifier.fillMaxSize(),
                state = rememberLazyListState(),
                contentPadding = PaddingValues(top = insets.top + metrics.topbarHeight + 20.dp, bottom = insets.bottom + 96.dp),
            ) {
                item(key = "title") { PageTitle(t.s.documentaries, appeared, Modifier.padding(bottom = 12.dp)) }
                when {
                    rows == null && failed == null -> item(key = "sk") { SkeletonRows(3) }
                    rows == null -> item(key = "err") { RowsError(t.catalogDown, t.s.retry, retry, onRetry) }
                    rows.isEmpty() -> item(key = "empty") { RowMessage(t.nothingHere) }
                    else -> itemsIndexed(rows, key = { _, r -> r.id }) { i, row ->
                        TitleRow(
                            row, memory,
                            onOpen = onOpen,
                            modifier = Modifier.padding(top = if (i == 0) 0.dp else metrics.rowsGap).riseIn("docs:${row.id}", appeared),
                        )
                    }
                }
            }
        }
    }
}
