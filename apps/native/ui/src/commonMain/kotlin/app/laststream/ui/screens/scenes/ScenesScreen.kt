package app.laststream.ui.screens.scenes

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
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
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.DiscoveryText
import app.laststream.core.i18n.Strings
import app.laststream.core.model.SceneCatalog
import app.laststream.core.model.SceneDef
import app.laststream.core.model.Scenes
import app.laststream.core.model.TitleSummary
import app.laststream.core.repo.AppGraph
import app.laststream.core.repo.AuthState
import app.laststream.ui.design.ContentRow
import app.laststream.ui.design.FocusableCard
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsChip
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsText
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.discover.PageColumn
import app.laststream.ui.screens.discover.localToday
import app.laststream.ui.screens.discover.wallClockMs
import app.laststream.ui.shell.FocusMemory
import app.laststream.ui.shell.RestoreFocus
import app.laststream.ui.shell.focusKey
import app.laststream.ui.shell.rememberFocusMemory
import kotlinx.coroutines.launch

/** Graine du tirage du jour pour le profil ouvert (le même que sur le web pour ce profil, ce jour-là). */
fun sceneSeed(graph: AppGraph): String {
    val profile = (graph.auth.state.value as? AuthState.SignedIn)?.profile?.id
    return Scenes.seed(localToday(), profile)
}

/** Les 10 scènes du jour du profil, celles déjà vues reléguées en fin de tirage. */
fun dailyScenes(graph: AppGraph): List<SceneDef> =
    Scenes.dailyPick(SceneCatalog.ALL, sceneSeed(graph), Scenes.freshSeen(graph.tonight.seenScenes(), wallClockMs()))

/**
 * Scènes cultes (parité web `ui/scenes.ts` + `ui/sceneReel.ts`) :
 * carrousel plein cadre des 10 scènes du jour, pastilles de filtre d'humeur, rangées par humeur avec sous-titre et
 * bouton « Tout enchaîner », cartes 16:9 à photogramme assombri et mode plein écran immersif.
 */
@Composable
fun ScenesScreen(id: String? = null) {
    val graph = LocalAppGraph.current
    val nav = LocalNavigator.current
    val text = DiscoveryText.current
    val en = isEnglish()
    val scope = rememberCoroutineScope()
    val memory = rememberFocusMemory()
    val daily = remember { dailyScenes(graph) }
    val seed = remember { sceneSeed(graph) }

    var selectedMood by remember { mutableStateOf("") }
    var reel by remember { mutableStateOf<SceneReelSession?>(null) }
    var open by remember(id) { mutableStateOf(id?.let { k -> SceneCatalog.ALL.firstOrNull { it.id == k } }) }
    var watchLaterIds by remember { mutableStateOf<Set<String>>(emptySet()) }

    LaunchedEffect(graph) {
        watchLaterIds = runCatching { graph.watched.watchLater().mapTo(mutableSetOf()) { it.id } }.getOrDefault(emptySet())
    }

    fun toggleWatchLater(title: TitleSummary) {
        val add = title.id !in watchLaterIds
        watchLaterIds = if (add) watchLaterIds + title.id else watchLaterIds - title.id
        scope.launch { runCatching { graph.watched.setWatchLater(title, add) } }
    }

    fun playFilmFromHere(scene: SceneDef) {
        scope.launch {
            val media = SceneMediaCache.resolve(graph, scene) ?: return@launch
            val (req, _) = scenePlay(graph.tonight, media.film, wallClockMs())
            reel = null
            open = null
            nav.go(Route.Player(req))
        }
    }

    RestoreFocus(memory) { daily.firstOrNull()?.let { memory.requester("scene:daily:${it.id}") } }

    Box(Modifier.fillMaxSize()) {
        ScenesPageBody(
            daily = daily,
            seed = seed,
            selectedMood = selectedMood,
            watchLaterIds = watchLaterIds,
            overlayActive = reel != null || open != null,
            en = en,
            scenesOfDayLabel = text.scenesOfDay,
            memory = memory,
            onSelectMood = { selectedMood = it },
            onOpenReel = { reel = it },
            onPlayFilmFromHere = ::playFilmFromHere,
            onToggleWatchLater = ::toggleWatchLater,
            onOpenInfo = { open = it },
        )
        reel?.let { session ->
            SceneReelOverlay(
                session = session,
                watchLaterIds = watchLaterIds,
                onPlayFilmFromHere = ::playFilmFromHere,
                onToggleWatchLater = ::toggleWatchLater,
                onOpenDialog = { scene -> reel = null; open = scene },
                onClose = { reel = null },
            )
        }
        SceneDialog(open) { open = null }
    }
}

@Composable
private fun ScenesPageBody(
    daily: List<SceneDef>,
    seed: String,
    selectedMood: String,
    watchLaterIds: Set<String>,
    overlayActive: Boolean,
    en: Boolean,
    scenesOfDayLabel: String,
    memory: FocusMemory,
    onSelectMood: (String) -> Unit,
    onOpenReel: (SceneReelSession) -> Unit,
    onPlayFilmFromHere: (SceneDef) -> Unit,
    onToggleWatchLater: (TitleSummary) -> Unit,
    onOpenInfo: (SceneDef) -> Unit,
) {
    val visibleRows = remember(selectedMood) {
        SCENE_MOOD_ROWS.filter { selectedMood.isEmpty() || it.id == selectedMood }
    }
    PageColumn(fullBleed = true) {
        item(key = "hero") {
            SceneHeroCarousel(
                daily = daily,
                watchLaterIds = watchLaterIds,
                overlayActive = overlayActive,
                memory = memory,
                onWatchScene = { idx -> onOpenReel(SceneReelSession(daily, idx, scenesOfDayLabel)) },
                onPlayFilmFromHere = onPlayFilmFromHere,
                onToggleWatchLater = onToggleWatchLater,
                onOpenInfo = onOpenInfo,
            )
        }
        item(key = "moods") { SceneMoodFilterBar(selectedMood, en, onSelectMood) }
        visibleRows.forEach { row ->
            item(key = "mood:${row.id}") {
                val scenes = remember(row.id, seed) { Scenes.forRow(SceneCatalog.ALL, row.id, seed).take(16) }
                val rowTitle = row.title(en)
                SceneRow(
                    title = rowTitle,
                    hint = row.hint(en),
                    rowId = row.id,
                    scenes = scenes,
                    memory = memory,
                    onChainAll = { onOpenReel(SceneReelSession(scenes, 0, rowTitle)) },
                    onOpen = { scene ->
                        val idx = scenes.indexOfFirst { it.id == scene.id }.coerceAtLeast(0)
                        onOpenReel(SceneReelSession(scenes, idx, rowTitle))
                    },
                )
            }
        }
    }
}

@Composable
private fun SceneMoodFilterBar(selected: String, en: Boolean, onSelect: (String) -> Unit) {
    val metrics = LocalLsMetrics.current
    LazyRow(
        Modifier.fillMaxWidth().padding(top = 6.dp),
        contentPadding = PaddingValues(horizontal = metrics.gutter),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        items(SCENE_FILTER_PILLS, key = { it.id }) { pill ->
            LsChip(pill.label(en), selected == pill.id, { onSelect(pill.id) })
        }
    }
}

/** Rangée de répliques avec sous-titre et bouton « Tout enchaîner » dans l'en-tête. */
@Composable
fun SceneRow(
    title: String,
    rowId: String,
    scenes: List<SceneDef>,
    memory: FocusMemory,
    hint: String? = null,
    onChainAll: (() -> Unit)? = null,
    onOpen: (SceneDef) -> Unit,
) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val metrics = LocalLsMetrics.current
    val en = isEnglish()
    ContentRow(
        items = scenes,
        title = title,
        key = { it.id },
        titleTrailing = {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                if (!hint.isNullOrBlank() && !metrics.isMobile) {
                    LsText(hint, style = type.bodySmall, color = colors.muted, maxLines = 1)
                }
                if (onChainAll != null && scenes.isNotEmpty()) {
                    LsButton(
                        text = if (en) "Play all" else "Tout enchaîner",
                        onClick = onChainAll,
                        kind = LsButtonKind.Ghost,
                        icon = LsIcons.Play,
                        size = LsButtonSize.Small,
                    )
                }
            }
        },
    ) { _, s ->
        SceneTile(s, { onOpen(s) }, Modifier.focusKey(memory, "scene:$rowId:${s.id}"))
    }
}

/**
 * Carte d'une réplique (`.sc-card`) : photogramme 16:9 du film avec voile sombre de lisibilité, réplique blanche
 * centrée en gras sur l'image, titre du film et année dessous.
 */
@Composable
fun SceneTile(s: SceneDef, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val metrics = LocalLsMetrics.current
    val lang = Strings.current.code
    val media = rememberSceneMedia(s)
    val w = if (metrics.isMobile) 244.dp else 306.dp
    val shape = RoundedCornerShape(metrics.cardRadius)
    val filmTitle = sceneFilmTitle(s, media)
    val filmYear = sceneFilmYear(s, media).toString()

    FocusableCard(onClick, modifier.width(w), contentDescription = s.q) {
        Column(
            Modifier
                .fillMaxWidth()
                .cardMedia(metrics.cardRadius)
                .clip(shape)
                .background(colors.surface)
                .border(1.dp, colors.line, shape),
        ) {
            Box(
                Modifier
                    .fillMaxWidth()
                    .aspectRatio(16f / 9f)
                    .background(colors.surface2),
                contentAlignment = Alignment.Center,
            ) {
                LsImage(
                    url = media?.backdropUrl,
                    contentDescription = filmTitle,
                    modifier = Modifier.fillMaxSize(),
                    contentScale = ContentScale.Crop,
                )
                Box(
                    Modifier.fillMaxSize().background(
                        Brush.verticalGradient(
                            0f to Color.Black.copy(alpha = 0.42f),
                            0.5f to Color.Black.copy(alpha = 0.56f),
                            1f to Color.Black.copy(alpha = 0.72f),
                        ),
                    ),
                )
                LsText(
                    sceneQuote(s, lang),
                    Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
                    style = type.body15.copy(fontSize = 16.sp, lineHeight = 20.sp, fontWeight = FontWeight.Bold),
                    color = colors.onMedia,
                    align = TextAlign.Center,
                    maxLines = 3,
                )
            }
            Column(
                Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                LsText(filmTitle, style = type.bodySmall.copy(fontWeight = FontWeight.Bold), color = colors.text, maxLines = 1)
                LsText(filmYear, style = type.cardMeta, color = colors.muted, maxLines = 1)
            }
        }
    }
}
