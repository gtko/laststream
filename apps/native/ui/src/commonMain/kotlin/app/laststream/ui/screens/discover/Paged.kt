package app.laststream.ui.screens.discover

import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.grid.LazyGridScope
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.ExploreText
import app.laststream.core.model.TitleSummary
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.screens.browse.SkeletonRows
import kotlinx.coroutines.CancellationException

/** Résultats page par page (« Afficher plus ») : titres sans doublon, fin quand une page revient vide. */
@Stable
class Paged internal constructor() {
    var items by mutableStateOf<List<TitleSummary>>(emptyList())
        internal set
    var page by mutableIntStateOf(0)
        internal set
    var loading by mutableStateOf(true)
        internal set
    var end by mutableStateOf(false)
        internal set
    var failed by mutableStateOf(false)
        internal set
    internal var wanted by mutableIntStateOf(1)

    /** Demande la page suivante. */
    fun more() {
        if (!loading && !end) wanted = page + 1
    }

    /** Ajoute une page reçue. */
    fun add(next: List<TitleSummary>) {
        val known = items.map { it.type to it.id }.toSet()
        val fresh = next.filter { (it.type to it.id) !in known }
        items = items + fresh
        page = wanted
        end = fresh.isEmpty()
        loading = false
    }
}

/** Charge [fetch] page par page tant que [key] ne change pas. */
@Composable
fun rememberPaged(vararg key: Any?, fetch: suspend (Int) -> List<TitleSummary>): Paged {
    val state = remember(*key) { Paged() }
    LaunchedEffect(state, state.wanted) {
        if (state.page >= state.wanted) return@LaunchedEffect
        state.loading = true
        try {
            state.add(fetch(state.wanted))
            state.failed = false
        } catch (e: CancellationException) {
            throw e
        } catch (_: Throwable) {
            state.failed = true
            state.loading = false
        }
    }
    return state
}

/** Bas d'une grille paginée : squelettes au premier chargement, message vide, « Afficher plus ». */
fun LazyGridScope.pagedFooter(paged: Paged, empty: String) {
    fullLine("paged:footer") {
        when {
            paged.items.isEmpty() && paged.loading -> SkeletonRows(1)
            paged.items.isEmpty() -> InfoBox(empty)
            !paged.end -> LsButton(ExploreText.current.loadMore, paged::more, Modifier.padding(top = 8.dp), kind = LsButtonKind.Ghost, enabled = !paged.loading)
        }
    }
}
