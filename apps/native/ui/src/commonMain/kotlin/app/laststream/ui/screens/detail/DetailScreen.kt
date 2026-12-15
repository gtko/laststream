package app.laststream.ui.screens.detail

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontWeight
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
import app.laststream.ui.design.LocalLsScreen
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsIcons
import app.laststream.ui.design.LsImage
import app.laststream.ui.design.LsLayout
import app.laststream.ui.design.LsRoundButton
import app.laststream.ui.design.LsSkeleton
import app.laststream.ui.design.LsText
import app.laststream.ui.design.LsToastHost
import app.laststream.ui.design.TitleLogo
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
    when (val l = load) {
        DetailLoad.Loading -> DetailFrame(null) { DetailSkeleton() }
        DetailLoad.Failed -> DetailError(onRetry = { attempt++ })
        is DetailLoad.Ready -> DetailContent(l.detail)
    }
}

/** Fond de la fiche (`.f-bg` + `.f-scrim`), fixe en mise en page large, en haut de page sur téléphone. */
@Composable
private fun DetailBackdrop(url: String?, modifier: Modifier) {
    val bg = Ls.colors.bg
    val mobile = Ls.metrics.isMobile
    Box(modifier) {
        LsImage(url, null, Modifier.matchParentSize(), alignment = BiasAlignment(0f, -0.6f))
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
private fun DetailFrame(backdrop: String?, scroll: ScrollState = rememberScrollState(), content: @Composable (Dp) -> Unit) {
    val metrics = Ls.metrics
    val nav = LocalNavigator.current
    BoxWithConstraints(Modifier.fillMaxSize().background(Ls.colors.bg)) {
        val h = maxHeight
        if (!metrics.isMobile) DetailBackdrop(backdrop, Modifier.fillMaxSize())
        Column(Modifier.fillMaxSize().verticalScroll(scroll)) {
            if (metrics.isMobile) {
                Box(Modifier.fillMaxWidth()) {
                    DetailBackdrop(backdrop, Modifier.fillMaxWidth().height(h * 0.58f))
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

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun DetailContent(detail: TitleDetail) {
    val graph = LocalAppGraph.current
    val nav = LocalNavigator.current
    val prefs = rememberAppPreferences()
    val metrics = Ls.metrics
    val colors = Ls.colors
    val scope = rememberCoroutineScope()
    val toast = rememberToastState()
    val s = Strings.current
    val french = s.code != "en"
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
    val gate = app.laststream.ui.screens.sources.rememberPlayGate(t, detail.trailerYoutubeKey)
    val playFocus = remember { FocusRequester() }
    LaunchedEffect(detail.summary.id) {
        if (metrics.isTv) repeat(10) { if (runCatching { playFocus.requestFocus() }.isSuccess) return@LaunchedEffect; delay(32) }
    }

    Box(Modifier.fillMaxSize()) {
        DetailFrame(t.backdropUrl) { h ->
            val screenW = LocalLsScreen.current?.width ?: 1280.dp
            // Premier écran (`.f-first`) : bloc d'infos en bas à gauche.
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
                    MetaLine(detail, if (!isSeries) EndTime.movieEndsText(detail.runtimeMin, resumeLeft(detail, resume, movieResume), now, utcOffsetMinutes(now)) else null)
                    t.rating?.takeIf { it > 0 }?.let { ScoreBlock(it, french) }
                    LsText(
                        t.overview?.takeIf { it.isNotBlank() } ?: tx("Pas de synopsis disponible.", "No synopsis available."),
                        style = Ls.type.body15.copy(fontSize = 16.sp, lineHeight = 1.55.em, shadow = if (Ls.perf.lite) null else Shadow(colors.shade.copy(alpha = 0.6f), Offset(0f, 1f), 12f)),
                        color = colors.soft, maxLines = 3,
                    )
                    FicheActions(
                        label = gate.label(DetailModel.playLabel(target, s)),
                        onPlay = { gate.run { play(mainRequest) } },
                        resumeFraction = resumeFraction(detail, resume, target),
                        resumeLeftMin = resumeLeft(detail, resume, movieResume)?.let { (it / 60).toInt().coerceAtLeast(1) },
                        trailerKey = detail.trailerYoutubeKey,
                        inList = inList,
                        onToggleList = {
                            scope.launch {
                                graph.library.setInMyList(t, !inList)
                                toast.show(if (!inList) tx("Ajouté à ma liste", "Added to my list") else tx("Retiré de ma liste", "Removed from my list"))
                            }
                        },
                        onSources = { sourcesFor = mainRequest },
                        playFocus = playFocus, downloadSlot = { app.laststream.ui.screens.downloads.DownloadButton(mainRequest) },
                    )
                }
            }
            // Panneaux (`.f-panels`) sur calque sombre.
            Column(
                Modifier.fillMaxWidth()
                    .background(if (metrics.isMobile) colors.bg else colors.bg.copy(alpha = 0.92f))
                    .heightIn(min = if (metrics.isMobile) h * 0.6f else h)
                    .padding(top = if (metrics.isMobile) 20.dp else 36.dp, bottom = if (metrics.isMobile) 120.dp else 96.dp),
                verticalArrangement = Arrangement.spacedBy(if (metrics.isMobile) 40.dp else 52.dp),
            ) {
                if (isSeries && detail.seasons.isNotEmpty()) {
                    EpisodesSection(detail, season, { season = it }, episodes, target, now, onPlay = { e -> play(PlayRequest(t, e.season, e.number, e.positionSec ?: 0.0)) })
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
    }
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

/** Boutons de la fiche (`.f-actions`) : Lecture (pastille pleine), reprise, Bande-annonce, Ma liste, Sources. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun FicheActions(
    label: String,
    onPlay: () -> Unit,
    resumeFraction: Float?,
    resumeLeftMin: Int?,
    trailerKey: String?,
    inList: Boolean,
    onToggleList: () -> Unit,
    onSources: () -> Unit,
    playFocus: FocusRequester, downloadSlot: @Composable () -> Unit = {},
) {
    val metrics = Ls.metrics
    val colors = Ls.colors
    val s = Strings.current
    val uri = LocalUriHandler.current
    val mobile = metrics.isMobile
    val trailer: () -> Unit = { trailerKey?.let { runCatching { uri.openUri("https://www.youtube.com/watch?v=$it") } } }
    val playBtn = @Composable { m: Modifier -> LsButton(label, onPlay, m, icon = LsIcons.Play, size = LsButtonSize.Pill, focusRequester = playFocus) }
    val resumeBar = @Composable {
        if (resumeFraction != null) {
            Row(Modifier.padding(horizontal = 6.dp).then(if (mobile) Modifier.fillMaxWidth() else Modifier.width(260.dp)), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Box(Modifier.weight(1f).height(4.dp).clip(RoundedCornerShape(2.dp)).background(colors.line2)) {
                    Box(Modifier.fillMaxWidth(resumeFraction).height(4.dp).clip(RoundedCornerShape(2.dp)).background(colors.accent))
                }
                if (resumeLeftMin != null) {
                    val v = if (resumeLeftMin >= 60) EndTime.formatMinutes(resumeLeftMin) else "$resumeLeftMin min"
                    LsText(tx("reste $v", "$v left"), style = Ls.type.contLeft, color = colors.dim, maxLines = 1)
                }
            }
        }
    }
    val others = @Composable { m: Modifier ->
        // Sans bande-annonce connue, le bouton n'est pas affiché (pas de bouton mort).
        if (trailerKey != null) LsButton(s.trailer, trailer, m, kind = LsButtonKind.Ghost, icon = LsIcons.Play, size = LsButtonSize.Pill)
        LsRoundButton(if (inList) LsIcons.Check else LsIcons.Plus, onToggleList, if (inList) s.inMyList else s.addToMyList, size = 56.dp, selected = inList)
        LsRoundButton(LsIcons.Dots, onSources, s.sources, size = 56.dp); downloadSlot()
    }
    if (mobile) {
        Column(Modifier.fillMaxWidth().padding(top = 4.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            playBtn(Modifier.fillMaxWidth())
            resumeBar()
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) { others(Modifier.weight(1f)) }
        }
    } else {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            FlowRow(
                Modifier.padding(top = 4.dp),
                horizontalArrangement = Arrangement.spacedBy(14.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
                itemVerticalAlignment = Alignment.CenterVertically,
            ) {
                playBtn(Modifier)
                others(Modifier)
            }
            // Avancement de la reprise sous la rangée, pour garder les boutons sur une ligne.
            resumeBar()
        }
    }
}

@Composable
internal fun SectionTitle(text: String, modifier: Modifier = Modifier) {
    LsText(text, modifier.padding(start = Ls.metrics.gutter, end = Ls.metrics.gutter), style = Ls.type.sectionTitle, maxLines = 1)
}

/** Jour courant AAAA-MM-JJ (épisodes pas encore diffusés). */
internal fun today(now: Long): String = isoDay(now)
