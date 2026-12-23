package app.laststream.ui.screens.social

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.ForumStrings
import app.laststream.core.i18n.SocialStrings
import app.laststream.core.i18n.fill
import app.laststream.core.model.FriendNote
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.TitleSummary
import app.laststream.ui.design.ContentRow
import app.laststream.ui.design.FocusableCard
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsChip
import app.laststream.ui.design.LsText
import app.laststream.ui.design.PosterCard
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route

/** Onglets de la fiche d'un ami (`FriendProfileScreen`). */
enum class FriendProfileTab { Activity, Library, Notes, Compatibility }

/** Sous-sections de la bibliothèque partagée d'un ami. */
enum class FriendLibraryBucket { MyList, Watched, Favorites }

/** Filtre de type dans la bibliothèque d'un ami (`friendLibrary.ts`). */
enum class FriendLibraryTypeFilter { All, Movies, Series }

/** Mode rapide dans la bibliothèque d'un ami. */
enum class FriendLibraryMode { All, Common, Unseen }

/** Tri de la bibliothèque d'un ami. */
enum class FriendLibrarySort { Recent, Az, Za }

/** Paramètres de filtrage et de tri de la bibliothèque d'un ami. */
data class FriendLibraryQuery(
    val bucket: FriendLibraryBucket = FriendLibraryBucket.MyList,
    val search: String = "",
    val type: FriendLibraryTypeFilter = FriendLibraryTypeFilter.All,
    val mode: FriendLibraryMode = FriendLibraryMode.All,
    val sort: FriendLibrarySort = FriendLibrarySort.Recent,
)

/** Résultat pur du calcul de compatibilité de goûts entre deux bibliothèques. */
data class TasteCompatibility(
    val scorePct: Int,
    val common: List<TitleSummary>,
    val toDiscover: List<TitleSummary>,
)

private fun matchesLibraryType(t: TitleSummary, type: FriendLibraryTypeFilter): Boolean = when (type) {
    FriendLibraryTypeFilter.All -> true
    FriendLibraryTypeFilter.Movies -> t.type == MediaType.Movie
    FriendLibraryTypeFilter.Series -> t.type == MediaType.Series
}

private fun matchesLibraryMode(t: TitleSummary, mode: FriendLibraryMode, myListIds: Set<String>, myWatchedIds: Set<String>): Boolean = when (mode) {
    FriendLibraryMode.All -> true
    FriendLibraryMode.Common -> t.id in myListIds || t.id in myWatchedIds
    FriendLibraryMode.Unseen -> t.id !in myWatchedIds
}

/** Filtre et trie les titres de la bibliothèque partagée d'un ami (fonction pure). */
fun filterFriendLibrary(
    items: List<TitleSummary>,
    query: FriendLibraryQuery,
    myListIds: Set<String>,
    myWatchedIds: Set<String>,
): List<TitleSummary> {
    val q = query.search.trim().lowercase()
    val filtered = items.filter { t ->
        (q.isEmpty() || q in t.title.lowercase()) &&
            matchesLibraryType(t, query.type) &&
            matchesLibraryMode(t, query.mode, myListIds, myWatchedIds)
    }
    return when (query.sort) {
        FriendLibrarySort.Recent -> filtered
        FriendLibrarySort.Az -> filtered.sortedBy { it.title.lowercase() }
        FriendLibrarySort.Za -> filtered.sortedByDescending { it.title.lowercase() }
    }
}

/** Calcule le pourcentage de compatibilité de goûts (indice de Jaccard pondéré), titres communs et découvertes. */
fun computeTasteCompatibility(friendTitles: List<TitleSummary>, myTitles: List<TitleSummary>): TasteCompatibility {
    val friendUnique = friendTitles.distinctBy { it.id }
    val myIds = myTitles.map { it.id }.toSet()
    val common = friendUnique.filter { it.id in myIds }
    val toDiscover = friendUnique.filter { it.id !in myIds }
    val unionSize = (friendUnique.map { it.id }.toSet() + myIds).size
    val score = if (unionSize == 0) 0 else ((common.size * 100) / unionSize).coerceIn(0, 100)
    return TasteCompatibility(score, common, toDiscover)
}

/** Libellé d'un onglet de la fiche ami. */
fun friendProfileTabLabel(tab: FriendProfileTab, fs: ForumStrings): String = when (tab) {
    FriendProfileTab.Activity -> fs.tabActivity
    FriendProfileTab.Library -> fs.tabLibrary
    FriendProfileTab.Notes -> fs.tabNotes
    FriendProfileTab.Compatibility -> fs.tabCompatibility
}

/**
 * Onglet « Bibliothèque partagée » d'un ami (`friendLibrary.ts`) : sous-vues Ma liste / Vus / Coups de cœur,
 * recherche, filtres Films/Séries, modes En commun / Pas encore vus, tri et ajout direct à ma liste.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun FriendLibrarySection(
    myListTitles: List<TitleSummary>,
    watchedTitles: List<TitleSummary>,
    favoriteTitles: List<TitleSummary>,
    myOwnListIds: Set<String>,
    myOwnWatchedIds: Set<String>,
    onAddToMyList: (TitleSummary) -> Unit,
    modifier: Modifier = Modifier,
) {
    val fs = ForumStrings.current
    val metrics = LocalLsMetrics.current
    var query by remember { mutableStateOf(FriendLibraryQuery()) }
    val searchState = rememberTextFieldState()
    val effectiveQuery = query.copy(search = searchState.text.toString())
    val source = when (effectiveQuery.bucket) {
        FriendLibraryBucket.MyList -> myListTitles
        FriendLibraryBucket.Watched -> watchedTitles
        FriendLibraryBucket.Favorites -> favoriteTitles
    }
    val shown = filterFriendLibrary(source, effectiveQuery, myOwnListIds, myOwnWatchedIds)
    Column(modifier.padding(horizontal = metrics.gutter), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        FriendLibraryControls(effectiveQuery, searchState) { query = it }
        if (shown.isEmpty()) {
            SocialNote(fs.emptyLibrary)
        } else {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                shown.forEach { title ->
                    FriendLibraryCard(title, title.id in myOwnListIds, title.id in myOwnWatchedIds, onAddToMyList)
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun FriendLibraryControls(
    query: FriendLibraryQuery,
    searchState: androidx.compose.foundation.text.input.TextFieldState,
    onChange: (FriendLibraryQuery) -> Unit,
) {
    val fs = ForumStrings.current
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        LsChip(fs.subMyList, query.bucket == FriendLibraryBucket.MyList, { onChange(query.copy(bucket = FriendLibraryBucket.MyList)) })
        LsChip(fs.subWatched, query.bucket == FriendLibraryBucket.Watched, { onChange(query.copy(bucket = FriendLibraryBucket.Watched)) })
        LsChip(fs.subFavorites, query.bucket == FriendLibraryBucket.Favorites, { onChange(query.copy(bucket = FriendLibraryBucket.Favorites)) })
    }
    SocialField(searchState, fs.searchLibrary, Modifier.widthIn(max = 520.dp))
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        LsChip(fs.filterAll, query.type == FriendLibraryTypeFilter.All, { onChange(query.copy(type = FriendLibraryTypeFilter.All)) })
        LsChip(fs.filterMovies, query.type == FriendLibraryTypeFilter.Movies, { onChange(query.copy(type = FriendLibraryTypeFilter.Movies)) })
        LsChip(fs.filterSeries, query.type == FriendLibraryTypeFilter.Series, { onChange(query.copy(type = FriendLibraryTypeFilter.Series)) })
        LsChip(fs.modeCommon, query.mode == FriendLibraryMode.Common, {
            onChange(query.copy(mode = if (query.mode == FriendLibraryMode.Common) FriendLibraryMode.All else FriendLibraryMode.Common))
        })
        LsChip(fs.modeUnseen, query.mode == FriendLibraryMode.Unseen, {
            onChange(query.copy(mode = if (query.mode == FriendLibraryMode.Unseen) FriendLibraryMode.All else FriendLibraryMode.Unseen))
        })
        LsChip(fs.sortRecent, query.sort == FriendLibrarySort.Recent, { onChange(query.copy(sort = FriendLibrarySort.Recent)) })
        LsChip(fs.sortAz, query.sort == FriendLibrarySort.Az, { onChange(query.copy(sort = FriendLibrarySort.Az)) })
        LsChip(fs.sortZa, query.sort == FriendLibrarySort.Za, { onChange(query.copy(sort = FriendLibrarySort.Za)) })
    }
}

@Composable
private fun FriendLibraryCard(
    title: TitleSummary,
    inMine: Boolean,
    seenByMe: Boolean,
    onAdd: (TitleSummary) -> Unit,
) {
    val fs = ForumStrings.current
    val nav = LocalNavigator.current
    val badge = when {
        inMine -> fs.commonBadge
        seenByMe -> fs.alreadySeenBadge
        else -> null
    }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        PosterCard(title.title, title.posterUrl, { nav.go(Route.Detail(title.type, title.id)) }, subtitle = badge)
        LsButton(
            if (inMine) fs.inMyList else fs.addToMyList,
            { if (!inMine) onAdd(title) },
            kind = LsButtonKind.Ghost,
            size = LsButtonSize.Small,
            enabled = !inMine,
        )
    }
}

/**
 * Onglet « Notes & avis » d'un ami (`friendNotes.ts`) : notes horodatées avec gestion anti-spoiler cliquable et
 * ouverture directe du titre à la position de la note.
 */
@Composable
fun FriendNotesSection(
    friendName: String,
    notes: List<FriendNote>,
    modifier: Modifier = Modifier,
) {
    val s = SocialStrings.current
    val metrics = LocalLsMetrics.current
    var revealed by remember { mutableStateOf(setOf<String>()) }
    Column(modifier.padding(horizontal = metrics.gutter), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        SectionHead(s.hisNotes)
        if (notes.isEmpty()) {
            SocialNote(fill(s.notesEmpty, "v" to friendName))
        } else {
            notes.forEach { note ->
                FriendNoteItem(
                    note = note,
                    revealed = !note.hidden || note.id in revealed,
                    onReveal = { revealed = revealed + note.id },
                )
            }
        }
    }
}

@Composable
private fun FriendNoteItem(note: FriendNote, revealed: Boolean, onReveal: () -> Unit) {
    val nav = LocalNavigator.current
    val posText = clockOf(note.positionSec)
    val where = listOfNotNull(note.title?.title, episodeCode(note.season, note.episode).ifEmpty { null }, posText).joinToString(" · ")
    val onClick: () -> Unit = {
        if (!revealed) onReveal()
        else note.title?.let { t -> nav.go(Route.Player(PlayRequest(t, note.season, note.episode, note.positionSec))) }
    }
    FocusableCard(onClick, Modifier.fillMaxWidth().widthIn(max = 900.dp), contentDescription = where) {
        FriendNoteBody(note, where, posText, revealed, active)
    }
}

@Composable
private fun FriendNoteBody(note: FriendNote, where: String, posText: String, revealed: Boolean, active: Boolean) {
    val fs = ForumStrings.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val shape = RoundedCornerShape(14.dp)
    Column(
        Modifier.fillMaxWidth().clip(shape).background(if (active) colors.surface2 else colors.surface)
            .border(1.dp, colors.line, shape).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            LsText(where, Modifier.weight(1f), style = type.cardMeta, color = colors.dim, maxLines = 1)
            if (revealed && note.title != null) LsText(fill(fs.openAtPos, "pos" to posText), style = type.chip, color = colors.accent)
        }
        val text = when {
            !revealed -> fs.spoilerNote
            note.emoji -> note.body
            else -> "« ${note.body} »"
        }
        val style = when {
            !revealed -> type.bodySmall
            note.emoji -> type.body15.copy(fontSize = 24.sp)
            else -> type.body15
        }
        LsText(text, style = style, color = if (!revealed) colors.soft else colors.text)
    }
}

/** Onglet « Compatibilité de goûts » : jauge de correspondance, titres en commun et titres à découvrir chez l'ami. */
@Composable
fun FriendCompatibilitySection(
    friendName: String,
    compatibility: TasteCompatibility,
    modifier: Modifier = Modifier,
) {
    val fs = ForumStrings.current
    val nav = LocalNavigator.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val metrics = LocalLsMetrics.current
    val shape = RoundedCornerShape(16.dp)
    Column(modifier, verticalArrangement = Arrangement.spacedBy(20.dp)) {
        Column(
            Modifier.padding(horizontal = metrics.gutter).fillMaxWidth().widthIn(max = 760.dp)
                .clip(shape).background(colors.surface).border(1.dp, colors.line, shape).padding(18.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            LsText(fs.tasteMatch, style = type.rowTitle)
            LsText(fill(fs.tasteMatchScore, "pct" to compatibility.scorePct), style = type.sectionTitle, color = colors.accent)
            Box(Modifier.fillMaxWidth().height(10.dp).clip(RoundedCornerShape(999.dp)).background(colors.surface2)) {
                val fraction = (compatibility.scorePct / 100f).coerceIn(0f, 1f)
                Box(Modifier.fillMaxWidth(fraction).height(10.dp).clip(RoundedCornerShape(999.dp)).background(colors.accent))
            }
        }
        if (compatibility.common.isNotEmpty()) {
            SectionHead(fs.modeCommon, Modifier.padding(horizontal = metrics.gutter))
            ContentRow(compatibility.common, key = { "common:${it.id}" }) { _, t ->
                PosterCard(t.title, t.posterUrl, { nav.go(Route.Detail(t.type, t.id)) })
            }
        }
        if (compatibility.toDiscover.isNotEmpty()) {
            SectionHead(fill(fs.titlesToDiscover, "name" to friendName), Modifier.padding(horizontal = metrics.gutter))
            ContentRow(compatibility.toDiscover, key = { "disc:${it.id}" }) { _, t ->
                PosterCard(t.title, t.posterUrl, { nav.go(Route.Detail(t.type, t.id)) })
            }
        }
    }
}
