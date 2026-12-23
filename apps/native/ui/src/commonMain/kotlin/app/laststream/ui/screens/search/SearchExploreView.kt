package app.laststream.ui.screens.search

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.Strings
import app.laststream.core.model.CollectionCategory
import app.laststream.core.model.CollectionFolder
import app.laststream.core.model.Collections
import app.laststream.core.model.StreamingService
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsChip
import app.laststream.ui.design.LsText

/**
 * Vue d'exploration lorsque le champ de recherche est vide (ui/searchExplore.ts, searchStudio.ts) :
 * humeurs, studios (cartes illustrées avec logos), services de streaming (logos + dégradés)
 * et collections (onglets + tuiles avec couvertures).
 */
@Composable
internal fun SearchExploreView(
    onPickMood: (SearchMoodItem) -> Unit,
    onPickStudio: (SearchStudioItem) -> Unit,
    onOpenFolder: (CollectionFolder) -> Unit,
    services: List<StreamingService> = emptyList(),
    onPickService: (StreamingService) -> Unit = {},
    categories: List<CollectionCategory> = Collections.catalog,
    modifier: Modifier = Modifier,
) {
    val french = Strings.current.code != "en"
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(26.dp)) {
        MoodsExploreBlock(french = french, onPickMood = onPickMood)
        StudiosExploreBlock(french = french, onPickStudio = onPickStudio)
        if (services.isNotEmpty()) {
            ServicesExploreBlock(services = services, french = french, onPickService = onPickService)
        }
        if (categories.isNotEmpty()) {
            CollectionsExploreBlock(categories = categories, french = french, onOpenFolder = onOpenFolder)
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun MoodsExploreBlock(french: Boolean, onPickMood: (SearchMoodItem) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        LsText(if (french) "Explorer par humeur" else "Explore by mood", style = Ls.type.rowTitle, maxLines = 1)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            for (mood in SearchExploreModel.MOODS) {
                LsChip(
                    text = SearchExploreModel.moodLabel(mood, french),
                    selected = false,
                    onClick = { onPickMood(mood) },
                )
            }
        }
    }
}

@Composable
private fun StudiosExploreBlock(french: Boolean, onPickStudio: (SearchStudioItem) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        LsText(if (french) "Explorer par studio" else "Explore by studio", style = Ls.type.rowTitle, maxLines = 1)
        Row(
            Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            for (studio in SearchExploreModel.STUDIOS) {
                StudioBrandCard(studio = studio, onClick = { onPickStudio(studio) })
            }
        }
    }
}

@Composable
private fun ServicesExploreBlock(
    services: List<StreamingService>,
    french: Boolean,
    onPickService: (StreamingService) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        LsText(if (french) "Services de streaming" else "Streaming services", style = Ls.type.rowTitle, maxLines = 1)
        Row(
            Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            for (svc in services) {
                StreamingServiceCard(service = svc, onClick = { onPickService(svc) })
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun CollectionsExploreBlock(
    categories: List<CollectionCategory>,
    french: Boolean,
    onOpenFolder: (CollectionFolder) -> Unit,
) {
    val defaultId = remember(categories) {
        categories.firstOrNull { it.id == Collections.SERVICES_CATEGORY }?.id ?: categories.first().id
    }
    var selectedCat by remember(categories) { mutableStateOf(defaultId) }
    val active = categories.firstOrNull { it.id == selectedCat } ?: categories.first()

    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        LsText(if (french) "Collections" else "Collections", style = Ls.type.rowTitle, maxLines = 1)
        Row(
            Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            for (c in categories) {
                LsChip(text = c.title, selected = c.id == active.id, onClick = { selectedCat = c.id })
            }
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            for (folder in active.folders.take(16)) {
                CollectionCoverCard(folder = folder, onClick = { onOpenFolder(folder) })
            }
        }
    }
}
