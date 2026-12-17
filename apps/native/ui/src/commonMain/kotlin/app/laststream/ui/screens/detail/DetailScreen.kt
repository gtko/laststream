package app.laststream.ui.screens.detail

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.BiasAlignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.laststream.core.api.isoDay
import app.laststream.core.api.systemNowMillis
import app.laststream.core.i18n.Strings
import app.laststream.core.model.Episode
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.TitleDetail
import app.laststream.core.model.TitleSummary
import app.laststream.core.model.TrailerVideo
import app.laststream.core.repo.TitleRatings
import app.laststream.ui.design.LocalLsScreen
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsLayout
import app.laststream.ui.design.LsRoundButton
import app.laststream.ui.design.LsSkeleton
import app.laststream.ui.design.LsText
import app.laststream.ui.design.LsToastHost
import app.laststream.ui.design.rememberShimmer
import app.laststream.ui.design.rememberToastState
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import app.laststream.ui.screens.settings.AppPreferences
import app.laststream.ui.screens.settings.rememberAppPreferences
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private sealed interface DetailLoad {
    data object Loading : DetailLoad
    data object Failed : DetailLoad
    data class Ready(val detail: TitleDetail) : DetailLoad
}

/**
 * Fiche d'un film ou d'une série (`apps/web/src/ui/fiche.ts`) : fond plein écran voilé avec bande-annonce
 * d'ambiance, logo du titre, méta, score, plateformes, synopsis, rangée d'actions unique et « Ta note » ;
 * puis, sur calque sombre, épisodes (série), casting, bandes-annonces, saga, similaires et infos.
 */
@Composable
fun DetailScreen(type: MediaType, id: String, origin: Rect? = null) {
    val graph = LocalAppGraph.current
    var attempt by remember(type, id) { mutableIntStateOf(0) }
    val load by produceState<DetailLoad>(DetailLoad.Loading, type, id, attempt) {
        value = DetailLoad.Loading
        value = runCatching { graph.catalog.detail(type, id) }.fold({ DetailLoad.Ready(it) }, { DetailLoad.Failed })
    }
    DetailZoomSurface(origin) {
        when (val l = load) {
            DetailLoad.Loading -> DetailFrame(null) { DetailSkeleton() }
            DetailLoad.Failed -> DetailError(onRetry = { attempt++ })
            is DetailLoad.Ready -> DetailContent(l.detail)
        }
    }
}

/** Fond de la fiche (`.f-bg` + `.f-scrim`), fixe en mise en page large, en haut de page sur téléphone. */
@Composable
private fun DetailBackdrop(url: String?, modifier: Modifier, videoOverlay: (@Composable BoxScope.() -> Unit)? = null) {
    val bg = Ls.colors.bg
    val mobile = Ls.metrics.isMobile
    Box(modifier) {
        LsImage(url, null, Modifier.matchParentSize(), alignment = BiasAlignment(0f, -0.6f))
        videoOverlay?.invoke(this)
        if (mobile) {
            Box(Modifier.matchParentSize().background(Brush.verticalGradient(0f to bg.copy(alpha = 0.55f), 0.22f to bg.copy(alpha = 0f), 0.25f to bg.copy(alpha = 0f), 0.62f to bg.copy(alpha = 0.55f), 1f to bg)))
        } else {
            Box(Modifier.matchParentSize().background(Brush.horizontalGradient(0f to bg, 0.28f to bg.copy(alpha = 0.78f), 0.62f to bg.copy(alpha = 0f))))
            Box(Modifier.matchParentSize().background(Brush.verticalGradient(0.48f to bg.copy(alpha = 0f), 0.72f to bg.copy(alpha = 0.35f), 1f to bg.copy(alpha = 0.92f))))
        }
    }
}

/** Cadre commun : fond, page qui défile, bouton Retour (sauf en TV, où Retour est sur la télécommande). */
@Composable
private fun DetailFrame(
    backdrop: String?,
    scroll: ScrollState = rememberScrollState(),
    videoOverlay: (@Composable BoxScope.() -> Unit)? = null,
    content: @Composable (Dp) -> Unit,
) {
    val metrics = Ls.metrics
    val nav = LocalNavigator.current
    BoxWithConstraints(Modifier.fillMaxSize().background(Ls.colors.bg)) {
        val h = maxHeight
        if (!metrics.isMobile) DetailBackdrop(backdrop, Modifier.fillMaxSize(), videoOverlay)
        Column(Modifier.fillMaxSize().verticalScroll(scroll)) {
            if (metrics.isMobile) {
                Box(Modifier.fillMaxWidth()) {
                    DetailBackdrop(backdrop, Modifier.fillMaxWidth().height(h * 0.58f), videoOverlay)
                    Column { content(h) }
                }
            } else content(h)
        }
        if (!metrics.isTv) {
            LsRoundButton(
                LsIcons.Back, { nav.back() }, Strings.current.back,
                Modifier.padding(start = metrics.gutter, top = if (metrics.isMobile) 12.dp else 22.dp),
            )
        }
    }
}

/** Squelette pendant le chargement (`ficheSkeleton`). */
@Composable
private fun DetailSkeleton() {
    val metrics = Ls.metrics
    val shimmer = rememberShimmer()
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val maxWidth = this.maxWidth
        Column(
            Modifier.fillMaxWidth().heightIn(min = 520.dp).padding(start = metrics.gutter, end = metrics.gutter, top = 160.dp, bottom = 60.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            LsSkeleton(Modifier.width(minOf(420.dp, maxWidth - metrics.gutter * 2)).height(72.dp), shimmer = shimmer)
            LsSkeleton(Modifier.width(260.dp).height(18.dp), radius = 6.dp, shimmer = shimmer)
            LsSkeleton(Modifier.width(180.dp).height(18.dp), radius = 6.dp, shimmer = shimmer)
            LsSkeleton(Modifier.width(minOf(560.dp, maxWidth - metrics.gutter * 2)).height(16.dp), radius = 6.dp, shimmer = shimmer)
            LsSkeleton(Modifier.width(minOf(480.dp, maxWidth - metrics.gutter * 2)).height(16.dp), radius = 6.dp, shimmer = shimmer)
            Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                LsSkeleton(Modifier.width(180.dp).height(56.dp), radius = 28.dp, shimmer = shimmer)
                LsSkeleton(Modifier.size(56.dp), radius = 28.dp, shimmer = shimmer)
                LsSkeleton(Modifier.size(56.dp), radius = 28.dp, shimmer = shimmer)
            }
        }
    }
}

@Composable
private fun DetailError(onRetry: () -> Unit) {
    val nav = LocalNavigator.current
    val s = Strings.current
    Box(Modifier.fillMaxSize().background(Ls.colors.bg), contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(18.dp)) {
            LsText(tx("Cette fiche n’a pas pu être chargée.", "This title page could not be loaded."), style = Ls.type.meta, color = Ls.colors.muted)
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                val focus = remember { FocusRequester() }
                LsButton(s.retry, onRetry, focusRequester = focus)
                LsButton(s.back, { nav.back() }, kind = LsButtonKind.Ghost)
                LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
            }
        }
    }
}

@Composable
private fun DetailContent(detail: TitleDetail) {
    val graph = LocalAppGraph.current
    val nav = LocalNavigator.current
    val prefs = rememberAppPreferences()
    val metrics = Ls.metrics
    val scope = rememberCoroutineScope()
    val toast = rememberToastState()
    val user = rememberDetailUser(detail, toast)
    val overlays = rememberDetailOverlays(detail)
    val t = detail.summary
    val isSeries = t.type == MediaType.Series

    val myList by graph.library.myList.collectAsState()
    val inList = myList.any { it.id == t.id && it.type == t.type }
    val continueList by graph.library.continueWatching.collectAsState()
    val resume = continueList.firstOrNull { it.id == t.id && it.type == t.type }
    val movieResume by produceState<Double?>(null, t.id) {
        if (!isSeries) value = runCatching { graph.library.resumePosition(t.type, t.id) }.getOrNull()
    }
    val target = remember(detail, resume, movieResume) { DetailModel.playTarget(detail, resume, movieResume) }
    val now by produceState(systemNowMillis()) {
        while (true) {
            delay(30_000)
            value = systemNowMillis()
        }
    }

    var season by remember(detail) { mutableStateOf(DetailModel.initialSeason(detail, resume)) }
    val episodes by produceState<List<Episode>?>(null, t.id, season) {
        value = null
        val n = season ?: return@produceState
        value = runCatching { graph.catalog.episodes(t.id, n) }.getOrElse { emptyList() }
    }
    var sourcesFor by remember { mutableStateOf<PlayRequest?>(null) }
    val trailers = remember(detail, Strings.current.code) { TrailerSelector.candidates(detail, Strings.current.code) }
    var activeTrailer by remember(detail.summary.id) { mutableStateOf<TrailerVideo?>(null) }

    fun play(req: PlayRequest) {
        if (prefs.playMode == AppPreferences.PlayMode.Choose) sourcesFor = req else nav.go(Route.Player(req))
    }
    val mainRequest = PlayRequest(t, target.season, target.episode, target.startSec)
    val gate = app.laststream.ui.screens.sources.rememberPlayGate(t, trailers.firstOrNull()?.key)
    val playFocus = remember { FocusRequester() }
    LaunchedEffect(detail.summary.id) {
        if (metrics.isTv) repeat(10) { if (runCatching { playFocus.requestFocus() }.isSuccess) return@LaunchedEffect; delay(32) }
    }
    val ratings = rememberRatings(t.type, t.id, t.imdbId, LocalRatingsSource.current ?: graph.ratings)
    val left = resumeLeft(detail, resume, movieResume)
    val actions = ActionsModel(
        label = gate.label(DetailModel.playLabel(target, Strings.current)),
        resumeFraction = resumeFraction(detail, resume, target),
        resumeLeftMin = left?.let { (it / 60).toInt().coerceAtLeast(1) },
        resumeAt = target.startSec.takeIf { target.resume && it > 0 }?.let { DetailStrings.resumeAt(EndTime.clock(it)) },
        trailerKey = trailers.firstOrNull()?.key,
        inList = inList,
        watched = if (isSeries) null else user.watched.title,
        following = user.follow.following,
        hidden = overlays.hidden,
        vfAlertActive = overlays.vfWatch != null,
    )
    val handlers = ActionsHandlers(
        onPlay = { gate.run { play(mainRequest) } },
        onToggleList = {
            scope.launch {
                graph.library.setInMyList(t, !inList)
                toast.show(if (!inList) tx("Ajouté à ma liste", "Added to my list") else tx("Retiré de ma liste", "Removed from my list"))
            }
        },
        onSources = { sourcesFor = mainRequest },
        onToggleWatched = user::toggleTitleWatched,
        onToggleFollow = user::toggleFollow,
        onTrailer = trailers.firstOrNull()?.let { first -> { activeTrailer = first } },
        downloadSlot = { app.laststream.ui.screens.downloads.DownloadButton(mainRequest) },
        onShare = { overlays.shareOpen = true },
        onWatchWith = { overlays.watchWithOpen = true },
        onWhy = { overlays.whyOpen = true },
        onToggleHide = { overlays.hideOpen = true },
        onVfWatch = if (isSeries) ({ overlays.vfWatchOpen = true }) else null,
    )

    val scroll = rememberScrollState()
    var trailerMuted by remember(t.id) { mutableStateOf(true) }
    var trailerActive by remember(t.id) { mutableStateOf(false) }
    val autoplayOn = DetailTrailerPolicy.isAutoplayEnabled(prefs.options.trailerAutoplay.value, prefs.options.ambient.on)
    val backdropVideoOn = DetailTrailerPolicy.shouldAutoplay(trailers, Ls.perf.lite, Ls.perf.reducedMotion, autoplayOn)
    val trailerPaused = activeTrailer != null || sourcesFor != null || scroll.value > 320

    Box(Modifier.fillMaxSize()) {
        DetailFrame(
            backdrop = t.backdropUrl,
            scroll = scroll,
            videoOverlay = if (backdropVideoOn) {
                { DetailTrailerBackdrop(trailers, true, trailerPaused, trailerMuted, { trailerActive = it }, Modifier.matchParentSize()) }
            } else {
                null
            },
        ) { h ->
            FicheFirstScreen(
                detail, h,
                FicheInfo(
                    ends = if (isSeries) null else EndTime.movieEndsText(detail.runtimeMin, left, now, utcOffsetMinutes(now)),
                    ratings = ratings,
                    personal = overlays.personalRating,
                    onRate = { overlays.ratingOpen = true },
                    trailerActive = trailerActive,
                    trailerMuted = trailerMuted,
                    onToggleTrailerMute = { trailerMuted = !trailerMuted },
                ),
                actions, handlers, playFocus,
            )
            FichePanels(h) {
                if (isSeries && detail.seasons.isNotEmpty()) {
                    val watch = user.episodeWatch(detail, episodes.orEmpty(), today(now))
                    EpisodesSection(detail, season, { season = it }, episodes, target, now, onPlay = { e -> play(PlayRequest(t, e.season, e.number, e.positionSec ?: 0.0)) }, watch)
                }
                if (detail.cast.isNotEmpty()) CastSection(detail.cast)
                TrailersSection(trailers) { activeTrailer = it }
                CollectionSection(detail.collectionName, detail.collection, t.id) { nav.go(Route.Detail(it.type, it.id)) }
                if (detail.similar.isNotEmpty()) SimilarSection(detail.similar) { nav.go(Route.Detail(it.type, it.id)) }
                InfosSection(detail, ratings)
            }
        }
        SourcesDialog(sourcesFor, onDismiss = { sourcesFor = null }, onPick = { req, list, chosen ->
            sourcesFor = null
            app.laststream.ui.screens.player.SourceHandoff.put(req, list, chosen)
            nav.go(Route.Player(req))
        })
        activeTrailer?.let { current ->
            TrailerPlayerOverlay(t.title, trailers, current, onSelect = { activeTrailer = it }, onClose = { activeTrailer = null })
        }
        DetailOverlaysHost(detail, overlays, inList, user.follow.following, target, toast)
        LsToastHost(toast, Modifier.align(Alignment.BottomCenter))
    }
}

/** Infos affichées dans le bandeau de fiche : heure de fin, notes, note perso et contrôle son de la bande-annonce. */
private class FicheInfo(
    val ends: String?,
    val ratings: TitleRatings?,
    val personal: DetailPersonalRating,
    val onRate: () -> Unit,
    val trailerActive: Boolean = false,
    val trailerMuted: Boolean = true,
    val onToggleTrailerMute: () -> Unit = {},
)

/** Premier écran (`.f-first`) : bloc d'infos en bas à gauche (titre, méta, score, plateformes, synopsis, actions, ta note). */
@Composable
private fun FicheFirstScreen(detail: TitleDetail, h: Dp, info: FicheInfo, actions: ActionsModel, handlers: ActionsHandlers, playFocus: FocusRequester) {
    val metrics = Ls.metrics
    val colors = Ls.colors
    val t = detail.summary
    val screenW = LocalLsScreen.current?.width ?: 1280.dp
    val french = Strings.current.code != "en"
    val ratingCount = info.ratings?.let { ratingChips(it, french).size }?.coerceAtLeast(1) ?: 1
    Box(
        Modifier.fillMaxWidth().then(
            if (metrics.isMobile) Modifier.padding(start = metrics.gutter, end = metrics.gutter, top = maxOf(h * 0.58f - 170.dp, 60.dp), bottom = 20.dp)
            else Modifier.height(maxOf(h * 0.91f, 520.dp)).padding(start = metrics.gutter, end = metrics.gutter, bottom = h * 0.08f),
        ),
        contentAlignment = Alignment.BottomStart,
    ) {
        val infoWidth = when (metrics.layout) {
            LsLayout.Mobile -> screenW
            LsLayout.Tablet -> screenW * 0.7f
            LsLayout.Wide -> minOf(screenW * 0.44f, 640.dp)
        }
        Column(
            Modifier.widthIn(max = infoWidth),
            verticalArrangement = Arrangement.spacedBy(if (metrics.isMobile || h < 760.dp) 10.dp else 14.dp),
        ) {
            FicheTitle(t, screenW, compact = metrics.isMobile || h < 760.dp)
            MetaLine(detail, info.ends)
            t.rating?.takeIf { it > 0 }?.let { ScoreBlock(it, french, ratingCount) }
            DetailProvidersRow(detail.providers)
            LsText(
                t.overview?.takeIf { it.isNotBlank() } ?: tx("Pas de synopsis disponible.", "No synopsis available."),
                style = Ls.type.body15.copy(fontSize = 16.sp, lineHeight = 1.55.em, shadow = if (Ls.perf.lite) null else Shadow(colors.shade.copy(alpha = 0.6f), Offset(0f, 1f), 12f)),
                color = colors.soft, maxLines = 3,
            )
            FicheActions(actions, handlers, playFocus)
            PersonalRatingStrip(info.personal, info.onRate)
        }
        if (info.trailerActive) {
            DetailTrailerMuteButton(info.trailerMuted, info.onToggleTrailerMute, Modifier.align(Alignment.BottomEnd))
        }
    }
}

/** Panneaux (`.f-panels`) sur calque sombre : épisodes, casting, bandes-annonces, saga, similaires, infos. */
@Composable
private fun FichePanels(h: Dp, content: @Composable ColumnScope.() -> Unit) {
    val metrics = Ls.metrics
    Column(
        Modifier.fillMaxWidth()
            .background(if (metrics.isMobile) Ls.colors.bg else Ls.colors.bg.copy(alpha = 0.92f))
            .heightIn(min = if (metrics.isMobile) h * 0.6f else h)
            .padding(top = if (metrics.isMobile) 20.dp else 36.dp, bottom = if (metrics.isMobile) 120.dp else 96.dp),
        verticalArrangement = Arrangement.spacedBy(if (metrics.isMobile) 40.dp else 52.dp),
        content = content,
    )
}

/** Secondes restantes d'un film entamé, null sinon. */
private fun resumeLeft(detail: TitleDetail, resume: TitleSummary?, movieResume: Double?): Double? {
    if (detail.summary.type != MediaType.Movie) return null
    val pos = movieResume ?: resume?.resumePositionSec ?: return null
    if (pos <= 0) return null
    val p = resume?.progress
    val duration = if (p != null && p > 0.01f) pos / p else (detail.runtimeMin ?: return null) * 60.0
    return (duration - pos).takeIf { it > 0 }
}

private fun resumeFraction(detail: TitleDetail, resume: TitleSummary?, target: PlayTarget): Float? {
    if (!target.resume) return null
    if (detail.summary.type == MediaType.Series && (resume?.resumeSeason != target.season || resume?.resumeEpisode != target.episode)) return null
    return resume?.progress?.coerceIn(0.01f, 0.99f)
}

@Composable
internal fun SectionTitle(text: String, modifier: Modifier = Modifier) {
    LsText(text, modifier.padding(start = Ls.metrics.gutter, end = Ls.metrics.gutter), style = Ls.type.sectionTitle, maxLines = 1)
}

/** Jour courant AAAA-MM-JJ (épisodes pas encore diffusés). */
internal fun today(now: Long): String = isoDay(now)
