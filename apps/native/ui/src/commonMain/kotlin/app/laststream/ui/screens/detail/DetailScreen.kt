package app.laststream.ui.screens.detail

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import app.laststream.core.api.isoDay
import app.laststream.core.api.systemNowMillis
import app.laststream.core.i18n.Strings
import app.laststream.core.i18n.TrailerText
import app.laststream.ui.screens.trailer.TrailerPlayer
import app.laststream.ui.screens.trailer.rememberTrailerPlayback
import app.laststream.core.model.Episode
import app.laststream.core.model.MediaType
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.TitleDetail
import app.laststream.core.model.TitleSummary
import app.laststream.core.repo.TitleRatings
import app.laststream.ui.design.LocalLsScreen
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.MorphLayer
import app.laststream.ui.design.LsLayout
import app.laststream.ui.design.LsText
import app.laststream.ui.design.LsToastHost
import app.laststream.ui.design.TitleLogo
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
 * Fiche d'un film ou d'une série (apps/web/src/ui/fiche.ts) : fond plein écran voilé, logo du titre, méta, note, synopsis,
 * boutons Lecture / Bande-annonce / Ma liste / Sources ; puis, sur un calque sombre, épisodes (série), casting, titres
 * similaires et infos. Même page sur téléphone, TV et bureau ; seules la place et l'interaction changent.
 */
@Composable
fun DetailScreen(type: MediaType, id: String) {
    val graph = LocalAppGraph.current
    var attempt by remember(type, id) { mutableIntStateOf(0) }
    val load by produceState<DetailLoad>(DetailLoad.Loading, type, id, attempt) {
        value = DetailLoad.Loading
        value = runCatching { graph.catalog.detail(type, id) }.fold({ DetailLoad.Ready(it) }, { DetailLoad.Failed })
    }
    val scroll = rememberScrollState()
    val detail = (load as? DetailLoad.Ready)?.detail
    val media = rememberFicheMedia(detail)
    BoxWithConstraints(Modifier.fillMaxSize().background(Ls.colors.bg).ficheActivity(media)) {
        val h = maxHeight
        val morph = rememberFicheMorph(scroll, with(LocalDensity.current) { h.toPx() })
        val inView = FicheVideoRules.inView(scroll.value, with(LocalDensity.current) { h.toPx() })
        CompositionLocalProvider(LocalFicheMorph provides morph, LocalFicheMedia provides media, LocalFicheQuiet provides rememberFicheQuiet(media.video)) {
            if (load != DetailLoad.Failed) {
                FicheBg(detail?.summary?.backdropUrl, morph, scroll, h) {
                    media.video?.let { FicheVideoLayer(it, playing = inView && !media.trailerOpen) { media.handoff() } }
                }
            }
            when (val l = load) {
                DetailLoad.Loading -> DetailFrame(scroll) { DetailSkeleton() }
                DetailLoad.Failed -> DetailError(onRetry = { attempt++ })
                is DetailLoad.Ready -> DetailContent(l.detail, scroll)
            }
        }
    }
}

@Composable
private fun DetailContent(detail: TitleDetail, scroll: ScrollState) {
    val graph = LocalAppGraph.current
    val nav = LocalNavigator.current
    val prefs = rememberAppPreferences()
    val metrics = Ls.metrics
    val scope = rememberCoroutineScope()
    val toast = rememberToastState()
    val user = rememberDetailUser(detail, toast)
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
    // Heure de fin recalculée toutes les 30 s tant que la fiche est affichée (ficheEnds.ts).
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

    fun play(req: PlayRequest) {
        if (prefs.playMode == AppPreferences.PlayMode.Choose) sourcesFor = req else nav.go(Route.Player(req))
    }
    val mainRequest = PlayRequest(t, target.season, target.episode, target.startSec)
    val trailer = rememberTrailerPlayback(detail.trailers, detail.trailerYoutubeKey) { toast.show(TrailerText.current.unavailable) }
    val gate = app.laststream.ui.screens.sources.rememberPlayGate(t, detail.trailerYoutubeKey, onTrailer = trailer::play)
    val media = LocalFicheMedia.current
    SideEffect {
        media.handoff = { gate.run { play(mainRequest) } }
        media.trailerOpen = trailer.playing != null
    }
    val playFocus = remember { FocusRequester() }
    LaunchedEffect(detail.summary.id) {
        if (metrics.isTv) repeat(10) { if (runCatching { playFocus.requestFocus() }.isSuccess) return@LaunchedEffect; delay(32) }
    }
    val ratings = rememberRatings(t.type, t.id, t.imdbId, LocalRatingsSource.current ?: graph.ratings)
    val left = DetailModel.resumeLeft(detail, resume, movieResume)
    val actions = ActionsModel(
        label = gate.label(DetailModel.playLabel(target, Strings.current)),
        resumeFraction = DetailModel.resumeFraction(detail, resume, target),
        resumeLeftMin = left?.let { (it / 60).toInt().coerceAtLeast(1) },
        resumeAt = target.startSec.takeIf { target.resume && it > 0 }?.let { DetailStrings.resumeAt(EndTime.clock(it)) },
        trailerKey = detail.trailerYoutubeKey,
        inList = inList,
        watched = if (isSeries) null else user.watched.title,
        following = user.follow.following,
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
        onTrailer = trailer::play,
        onToggleWatched = user::toggleTitleWatched,
        onToggleFollow = user::toggleFollow,
        downloadSlot = { app.laststream.ui.screens.downloads.DownloadButton(mainRequest) },
    )

    Box(Modifier.fillMaxSize()) {
        DetailFrame(scroll) { h ->
            FicheFirstScreen(detail, h, FicheInfo(if (isSeries) null else EndTime.movieEndsText(detail.runtimeMin, left, now, utcOffsetMinutes(now)), ratings), actions, handlers, playFocus)
            FichePanels(h) {
                if (isSeries && detail.seasons.isNotEmpty()) {
                    val watch = user.episodeWatch(detail, episodes.orEmpty(), today(now))
                    EpisodesSection(detail, season, { season = it }, episodes, target, now, onPlay = { e -> play(PlayRequest(t, e.season, e.number, e.positionSec ?: 0.0)) }, watch)
                }
                if (detail.cast.isNotEmpty()) CastSection(detail.cast)
                if (detail.similar.isNotEmpty()) SimilarSection(detail.similar) { nav.go(Route.Detail(it.type, it.id)) }
                InfosSection(detail)
            }
        }
        SourcesDialog(sourcesFor, onDismiss = { sourcesFor = null }, onPick = { req, list, chosen ->
            sourcesFor = null
            app.laststream.ui.screens.player.SourceHandoff.put(req, list, chosen)
            nav.go(Route.Player(req))
        })
        LsToastHost(toast, Modifier.align(Alignment.BottomCenter))
        TrailerPlayer(trailer, t.title)
    }
}

/** Texte d'heure de fin et notes affichés sous le titre. */
private class FicheInfo(val ends: String?, val ratings: TitleRatings?)

/** Premier écran (`.f-first`) : bloc d'infos en bas à gauche (titre, méta, notes, synopsis, boutons). */
@Composable
private fun FicheFirstScreen(detail: TitleDetail, h: Dp, info: FicheInfo, actions: ActionsModel, handlers: ActionsHandlers, playFocus: FocusRequester) {
    val metrics = Ls.metrics
    val screenW = LocalLsScreen.current?.width ?: 1280.dp
    Box(Modifier.fillMaxWidth().then(firstScreenFrame(metrics.isMobile, metrics.gutter, h)), contentAlignment = Alignment.BottomStart) {
        val compact = metrics.isMobile || h < 760.dp
        Column(
            with(LocalFicheMorph.current) { Modifier.layer(MorphLayer.Info) }.widthIn(max = infoWidth(metrics.layout, screenW)),
            verticalArrangement = Arrangement.spacedBy(if (compact) 10.dp else 14.dp),
        ) {
            // Bande-annonce en grand (`is-quiet`) : le titre se réduit à 60 %, méta, notes et synopsis s'estompent.
            val quiet = LocalFicheQuiet.current
            Box(Modifier.graphicsLayer { val k = 1f - 0.4f * quiet.value; scaleX = k; scaleY = k; transformOrigin = TransformOrigin(0f, 1f) }) {
                FicheTitle(detail.summary, screenW, compact = compact)
            }
            Column(Modifier.graphicsLayer { alpha = 1f - quiet.value }, verticalArrangement = Arrangement.spacedBy(if (compact) 10.dp else 14.dp)) {
                FicheInfoLines(detail, info)
            }
            FicheActions(actions, handlers, playFocus)
        }
    }
}

/** Cadre du premier écran : sous le fond sur téléphone, 91 % de l'écran ailleurs. */
private fun firstScreenFrame(mobile: Boolean, gutter: Dp, h: Dp): Modifier =
    if (mobile) Modifier.padding(start = gutter, end = gutter, top = maxOf(h * 0.58f - 170.dp, 60.dp), bottom = 20.dp)
    else Modifier.height(maxOf(h * 0.91f, 520.dp)).padding(start = gutter, end = gutter, bottom = h * 0.08f)

/** Largeur du bloc d'infos (`.f-info`). */
private fun infoWidth(layout: LsLayout, screenW: Dp): Dp = when (layout) {
    LsLayout.Mobile -> screenW
    LsLayout.Tablet -> screenW * 0.7f
    LsLayout.Wide -> minOf(screenW * 0.44f, 640.dp)
}

/** Méta, notes et synopsis (s'estompent pendant la bande-annonce). */
@Composable
private fun FicheInfoLines(detail: TitleDetail, info: FicheInfo) {
    val colors = Ls.colors
    val t = detail.summary
    MetaLine(detail, info.ends)
    t.rating?.takeIf { it > 0 }?.let { ScoreBlock(it, Strings.current.code != "en") }
    RatingsRow(info.ratings)
    LsText(
        t.overview?.takeIf { it.isNotBlank() } ?: tx("Pas de synopsis disponible.", "No synopsis available."),
        style = Ls.type.body15.copy(fontSize = 16.sp, lineHeight = 1.55.em, shadow = if (Ls.perf.lite) null else Shadow(colors.shade.copy(alpha = 0.6f), Offset(0f, 1f), 12f)),
        color = colors.soft, maxLines = 3,
    )
}

/** Panneaux (`.f-panels`) sur calque sombre : épisodes, casting, similaires, infos. */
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

/** Titre (`.f-title`) : logo du titre, sinon le nom en Sora 800. */
@Composable
private fun FicheTitle(t: TitleSummary, screenW: Dp, compact: Boolean) {
    val metrics = Ls.metrics
    if (t.logoUrl != null) {
        TitleLogo(
            t.logoUrl, t.title,
            maxHeight = if (compact) 110.dp else 160.dp,
            maxWidth = if (metrics.isMobile) screenW * 0.8f else 480.dp,
        )
    } else {
        val size = if (metrics.isMobile) 40f else (screenW.value * 0.052f).coerceIn(40f, 76f)
        LsText(
            t.title,
            style = Ls.type.heroTitle.copy(
                fontSize = size.sp, lineHeight = 0.98.em,
                shadow = if (Ls.perf.lite) null else Shadow(Ls.colors.shade.copy(alpha = 0.5f), Offset(0f, 4f), 30f),
            ),
            color = Ls.colors.text,
        )
    }
}

/** Ligne de méta (`.f-meta`) : éléments séparés par « · », classification encadrée, heure de fin en fin de ligne. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun MetaLine(detail: TitleDetail, ends: String?) {
    val colors = Ls.colors
    val type = Ls.type
    val s = Strings.current
    val parts = DetailModel.metaParts(detail, s)
    val year = detail.summary.year?.toString()
    val style = type.meta.copy(fontSize = 15.sp, fontWeight = FontWeight.Medium)
    FlowRow(verticalArrangement = Arrangement.spacedBy(6.dp), itemVerticalAlignment = Alignment.CenterVertically) {
        var first = true
        // Comme `li + li::before` : le « · » précède l'élément et passe à la ligne avec lui.
        @Composable
        fun item(content: @Composable () -> Unit) {
            val lead = !first
            first = false
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (lead) LsText("·", Modifier.padding(horizontal = 10.dp), style = style, color = colors.dim)
                content()
            }
        }
        // Année puis classification, comme le web.
        if (year != null) item { LsText(year, style = style, color = colors.soft, maxLines = 1) }
        detail.certification?.takeIf { it.isNotBlank() }?.let { cert ->
            item {
                Box(Modifier.border(1.5.dp, colors.ink.copy(alpha = 0.6f), RoundedCornerShape(5.dp)).padding(horizontal = 8.dp, vertical = 1.dp)) {
                    LsText(cert, style = type.chip.copy(fontSize = 13.sp, fontWeight = FontWeight.Bold), color = colors.text, maxLines = 1)
                }
            }
        }
        for (p in parts) {
            if (p == year) continue
            item { LsText(p, style = style, color = colors.soft, maxLines = 1) }
        }
        if (!ends.isNullOrBlank()) item { LsText(ends, style = style, color = colors.muted, maxLines = 1) }
    }
}

/** Note d'ensemble (`.score-sum`) : anneau coloré selon l'appréciation, score sur 10, appréciation, nombre de notes. */
@Composable
private fun ScoreBlock(score: Double, french: Boolean) {
    val colors = Ls.colors
    val type = Ls.type
    val (label, tone) = DetailModel.scoreLabel(score, french)
    val track = colors.ink.copy(alpha = 0.14f)
    val inner = colors.bg.copy(alpha = 0.88f)
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        Box(
            Modifier.size(56.dp).drawBehindRing(score.toFloat() / 10f, tone, track, inner),
            contentAlignment = Alignment.Center,
        ) {
            LsText(DetailModel.scoreText(score, french), style = type.heroTitle.copy(fontSize = 19.sp, letterSpacing = (-0.02).em, lineHeight = 1.em), color = colors.text, maxLines = 1)
        }
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            LsText(label, style = type.rowTitle.copy(fontSize = 17.sp), color = colors.text, maxLines = 1)
            LsText(tx("d’après 1 note", "from 1 rating"), style = type.cardMeta.copy(fontSize = 12.sp), color = colors.dim, maxLines = 1)
        }
    }
}

private fun Modifier.drawBehindRing(fraction: Float, tone: Color, track: Color, inner: Color): Modifier = drawBehind {
    val r = size.minDimension / 2f
    drawCircle(track, radius = r)
    drawArc(tone, -90f, 360f * fraction.coerceIn(0f, 1f), useCenter = true)
    drawCircle(inner, radius = r - 4.dp.toPx())
}

@Composable
internal fun SectionTitle(text: String, modifier: Modifier = Modifier) {
    LsText(text, modifier.padding(start = Ls.metrics.gutter, end = Ls.metrics.gutter), style = Ls.type.sectionTitle, maxLines = 1)
}

/** Jour courant AAAA-MM-JJ (épisodes pas encore diffusés). */
internal fun today(now: Long): String = isoDay(now)
