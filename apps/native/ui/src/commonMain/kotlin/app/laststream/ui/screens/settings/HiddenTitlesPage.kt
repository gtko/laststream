package app.laststream.ui.screens.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import app.laststream.core.model.MediaType
import app.laststream.core.model.TitleSummary
import app.laststream.core.repo.WatchedRepository
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsText
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.screens.auth.errorText
import app.laststream.ui.screens.detail.tx
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/** Titres masqués visibles : filtre de type (null : tous) et recherche sans accents. */
internal fun filterHidden(items: List<TitleSummary>, type: MediaType?, query: String): List<TitleSummary> {
    val q = foldText(query)
    return items.filter { (type == null || it.type == type) && (q.isEmpty() || q in foldText(it.title)) }
}

/** Titres « Ne plus proposer » du profil, gardés sur le compte : relus à l'ouverture, retirés ou remis un par un. */
internal class HiddenTitles(private val watched: WatchedRepository) {
    var items by mutableStateOf<List<TitleSummary>?>(null); private set
    var removed by mutableStateOf<List<TitleSummary>>(emptyList()); private set
    var error by mutableStateOf<String?>(null); private set

    suspend fun load() = attempt { items = watched.hidden() }

    /** Réaffiche ces titres ; ceux déjà traités le restent si le réseau lâche en route. */
    suspend fun unhide(titles: List<TitleSummary>) = attempt {
        removed = emptyList()
        for (t in titles) {
            watched.setHidden(t, hidden = false)
            removed = removed + t
            items = items.orEmpty().filterNot { it.type == t.type && it.id == t.id }
        }
    }

    suspend fun undo() = attempt {
        for (t in removed) {
            watched.setHidden(t, hidden = true)
            removed = removed - t
            items = listOf(t) + items.orEmpty()
        }
    }

    private suspend fun attempt(block: suspend () -> Unit) {
        error = null
        try {
            block()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            error = errorText(e)
        }
    }
}

/** Carte « Titres masqués » intégrée dans Réglages › Accueil (`HomePage`). */
@Composable
internal fun HiddenTitlesHomeCard() {
    val overlay = LocalSettingsOverlay.current
    SettingsCard(
        tx("Titres masqués", "Hidden titles"),
        tx("Les titres retirés avec « Ne plus proposer » n’apparaissent plus sur l’accueil.", "Titles removed with “Don’t suggest again” no longer appear on Home."),
    ) {
        SettingRow(tx("Titres masqués", "Hidden titles"), tx("Les revoir et les réafficher.", "See them and show them again."), first = true) {
            SettingAction(tx("Gérer", "Manage"), { overlay.show { HiddenTitlesPage(onClose = overlay::close) } })
        }
    }
}

/** Page « Titres masqués » (`hidden.ts`) : filtres, recherche, réaffichage d'un titre ou de tous, avec annulation. */
@Composable
internal fun HiddenTitlesPage(onClose: () -> Unit) {
    val graph = LocalAppGraph.current
    val scope = rememberCoroutineScope()
    val state = remember(graph) { HiddenTitles(graph.watched) }
    LaunchedEffect(state) { state.load() }
    var type by remember { mutableStateOf<MediaType?>(null) }
    val query = rememberTextFieldState()
    val all = state.items

    OverlayPage(tx("Titres masqués", "Hidden titles"), onClose) {
        if (state.removed.isNotEmpty()) HiddenUndoBanner(state.removed.size) { scope.launch { state.undo() } }
        SettingMessage(state.error, error = true)
        SettingSegmented(
            listOf<Pair<MediaType?, String>>(null to tx("Tous", "All"), MediaType.Movie to tx("Films", "Movies"), MediaType.Series to tx("Séries", "Shows")),
            type,
        ) { type = it }
        SettingTextField(null, query, placeholder = tx("Filtrer les titres masqués…", "Filter hidden titles…"))
        if (all != null) {
            HiddenTitlesListCard(allEmpty = all.isEmpty(), shown = filterHidden(all, type, query.text.toString())) { t -> scope.launch { state.unhide(listOf(t)) } }
            if (all.isNotEmpty()) SettingAction(tx("Tout réafficher", "Unhide all"), { scope.launch { state.unhide(all) } })
        } else if (state.error == null) {
            SettingHint(tx("Chargement…", "Loading…"))
        }
    }
}

@Composable
private fun HiddenUndoBanner(count: Int, onUndo: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(Ls.colors.surface).padding(12.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        LsText(tx("$count titre(s) réaffiché(s).", "$count title(s) restored."), Modifier.weight(1f), style = Ls.type.bodySmall, color = Ls.colors.textHi)
        SettingAction(tx("Annuler", "Undo"), onUndo)
    }
}

@Composable
private fun HiddenTitlesListCard(allEmpty: Boolean, shown: List<TitleSummary>, onUnhide: (TitleSummary) -> Unit) {
    SettingsCard(null) {
        if (shown.isEmpty()) {
            SettingHint(
                if (allEmpty) tx("Aucun titre masqué pour l’instant.", "No hidden titles yet.")
                else tx("Aucun titre masqué ne correspond à ce filtre.", "No hidden title matches this filter."),
            )
            return@SettingsCard
        }
        shown.forEachIndexed { i, t ->
            SettingRow(t.title, if (t.type == MediaType.Series) tx("Série", "Show") else tx("Film", "Movie"), first = i == 0) {
                SettingAction(tx("Réafficher", "Unhide"), { onUnhide(t) })
            }
        }
    }
}
