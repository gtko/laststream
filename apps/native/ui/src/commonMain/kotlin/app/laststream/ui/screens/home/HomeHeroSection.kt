package app.laststream.ui.screens.home

import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.laststream.core.i18n.Strings
import app.laststream.core.model.MediaType
import app.laststream.core.model.TitleDetail
import app.laststream.core.model.TitleSummary
import app.laststream.core.model.TrailerVideo
import app.laststream.ui.design.Hero
import app.laststream.ui.design.HeroButtons
import app.laststream.ui.design.HeroDots
import app.laststream.ui.design.HeroSlide
import app.laststream.ui.design.LocalLsMetrics
import app.laststream.ui.design.LocalLsPerf
import app.laststream.ui.design.LocalLsScreen
import app.laststream.ui.design.LsLayout
import app.laststream.ui.design.LsSkeleton
import app.laststream.ui.design.rememberShimmer
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.screens.browse.formatScore
import app.laststream.ui.screens.detail.TrailerSelector
import app.laststream.ui.screens.settings.rememberAppPreferences
import app.laststream.ui.shell.LocalCatalogCache
import app.laststream.ui.shell.ShellText
import kotlinx.coroutines.delay

/** Durée d'une diapositive de la une (hero.ts `HERO_MS`). */
private const val HERO_MS = 10_000L

/** Délai d'inactivité du pointeur avant d'escamoter les textes pendant la bande-annonce (5 s). */
private const val HERO_IDLE_QUIET_MS = 5_000L

/** Hauteur de la une : 56,25 % de la largeur de l'écran, 600 dp au moins (520 sur tablette) ; bandeau sur téléphone. */
@Composable
internal fun heroHeight(): Dp {
    val metrics = LocalLsMetrics.current
    val vw = LocalLsScreen.current?.width ?: 1280.dp
    return if (metrics.isMobile) metrics.topbarHeight + vw * 0.5625f + 150.dp
    else maxOf(vw * 0.5625f, if (metrics.layout == LsLayout.Tablet) 520.dp else 600.dp)
}

@Composable
internal fun HeroSkeleton() {
    LsSkeleton(Modifier.fillMaxWidth().height(heroHeight()), radius = 0.dp, shimmer = rememberShimmer())
}

/** La une en carrousel : diapositive courante, bande-annonce vidéo optionnelle avec muet/son, pastilles et boutons. */
@Composable
internal fun HomeHero(
    items: List<TitleSummary>,
    playFocus: FocusRequester,
    onFocus: () -> Unit,
    onPlay: (TitleSummary) -> Unit,
    onInfo: (TitleSummary) -> Unit,
    kid: Boolean = false,
    isHeroInView: () -> Boolean = { true },
    overlayOpen: Boolean = false,
    onTrailer: (String, List<TrailerVideo>) -> Unit = { _, _ -> },
) {
    val cache = LocalCatalogCache.current
    val t = ShellText.current
    var index by rememberSaveable { mutableIntStateOf(0) }
    if (index >= items.size) index = 0
    var focused by remember { mutableStateOf(false) }
    var muted by remember { mutableStateOf(true) }
    var videoPlaying by remember { mutableStateOf(false) }
    var pointerTick by remember { mutableIntStateOf(0) }
    val heroInView by remember(isHeroInView) { derivedStateOf(isHeroInView) }
    val current = items[index]
    val quiet = rememberHeroQuiet(videoPlaying, index, pointerTick)

    PrefetchHeroDetails(items, index)
    LaunchedEffect(index, focused, items.size, videoPlaying) {
        if (focused || videoPlaying || items.size < 2) return@LaunchedEffect
        delay(HERO_MS)
        index = (index + 1) % items.size
    }

    val detail = cache.heroDetails["${current.type}:${current.id}"]
    val heroTrailers = remember(detail, Strings.current.code) {
        detail?.let { TrailerSelector.candidates(it, Strings.current.code) }.orEmpty()
    }
    val autoplayKey = heroTrailers.firstOrNull()?.key
    val autoplayEnabled = rememberHeroAutoplayAllowed(autoplayKey, kid, heroInView, overlayOpen)
    val rankInKind = items.take(index + 1).count { it.type == current.type }
    val slide = heroSlide(current, (rankInKind - 1).coerceAtLeast(0), detail, t)
    val dotsSlot: (@Composable () -> Unit)? = if (items.size > 1) ({ HeroDots(items.size, index, { index = it }) }) else null
    val bgOverlay = heroBackgroundOverlay(autoplayEnabled, autoplayKey, heroTrailers.drop(1).map { it.key }, heroInView, overlayOpen, muted) { videoPlaying = it }
    val soundSlot: (@Composable () -> Unit)? =
        if (videoPlaying) ({ HeroSoundButton(muted = muted, onToggle = { muted = !muted }) }) else null
    val trailerClick: (() -> Unit)? = heroTrailers.takeIf { it.isNotEmpty() }?.let { list -> { onTrailer(current.title, list) } }
    BoxWithConstraints(
        Modifier.fillMaxWidth()
            .onFocusChanged {
                focused = it.hasFocus
                if (it.hasFocus) {
                    pointerTick++
                    onFocus()
                }
            }
            .onHeroPointerActivity { pointerTick++ },
    ) {
        Hero(slide, quiet = quiet, dots = dotsSlot, backgroundOverlay = bgOverlay, soundControl = soundSlot) {
            HeroButtons(
                onPlay = { onPlay(current) },
                onInfo = { onInfo(current) },
                onTrailer = trailerClick,
                trailerEnabled = heroTrailers.isNotEmpty(),
                quiet = quiet,
                playLabel = t.heroPlay,
                trailerLabel = t.s.trailer,
                infoLabel = t.s.moreInfo,
                playFocus = playFocus,
            )
        }
    }
}

@Composable
private fun rememberHeroQuiet(videoPlaying: Boolean, index: Int, pointerTick: Int): Boolean {
    var idleQuiet by remember { mutableStateOf(false) }
    LaunchedEffect(videoPlaying, pointerTick, index) {
        if (!videoPlaying) {
            idleQuiet = false
            return@LaunchedEffect
        }
        idleQuiet = false
        delay(HERO_IDLE_QUIET_MS)
        idleQuiet = true
    }
    return videoPlaying && idleQuiet
}

private fun Modifier.onHeroPointerActivity(onActivity: () -> Unit): Modifier = pointerInput(Unit) {
    awaitPointerEventScope {
        while (true) {
            val type = awaitPointerEvent(PointerEventPass.Initial).type
            if (type == PointerEventType.Move || type == PointerEventType.Enter || type == PointerEventType.Press) {
                onActivity()
            }
        }
    }
}

private fun heroBackgroundOverlay(
    autoplayEnabled: Boolean,
    autoplayKey: String?,
    fallbackKeys: List<String>,
    heroInView: Boolean,
    overlayOpen: Boolean,
    muted: Boolean,
    onActiveChange: (Boolean) -> Unit,
): (@Composable androidx.compose.foundation.layout.BoxScope.() -> Unit)? {
    if (!autoplayEnabled || autoplayKey == null) return null
    return {
        HeroBackgroundVideo(
            trailerKey = autoplayKey,
            enabled = autoplayEnabled,
            heroInView = heroInView,
            overlayOpen = overlayOpen,
            muted = muted,
            onActiveChange = onActiveChange,
            fallbackKeys = fallbackKeys,
        )
    }
}

@Composable
private fun PrefetchHeroDetails(items: List<TitleSummary>, index: Int) {
    val graph = LocalAppGraph.current
    val cache = LocalCatalogCache.current
    val current = items[index]
    LaunchedEffect(current.type, current.id) {
        val key = "${current.type}:${current.id}"
        if (key !in cache.heroDetails) {
            runCatching { graph.catalog.detail(current.type, current.id) }.getOrNull()?.let { cache.heroDetails[key] = it }
        }
        items.getOrNull((index + 1) % items.size)?.let { next ->
            val k = "${next.type}:${next.id}"
            if (k !in cache.heroDetails) {
                runCatching { graph.catalog.detail(next.type, next.id) }.getOrNull()?.let { cache.heroDetails[k] = it }
            }
        }
    }
}

@Composable
private fun rememberHeroAutoplayAllowed(
    trailerKey: String?,
    kid: Boolean,
    heroInView: Boolean,
    overlayOpen: Boolean,
): Boolean {
    val perf = LocalLsPerf.current
    val prefs = rememberAppPreferences()
    return HeroVideoPolicy.shouldAutoplay(
        HeroAutoplayContext(
            trailerKey = trailerKey,
            reducedMotion = perf.reducedMotion,
            liteMode = perf.lite,
            heroAutoplayPref = prefs.options.trailerAutoplay.value,
            ambientOn = prefs.options.ambient.on,
            kidProfile = kid,
            heroInView = heroInView,
            overlayOpen = overlayOpen,
        ),
    )
}

/** Diapositive de la une pour un titre : « Tendance n°1 · Film », année, genres, durée, âge, note et appréciation. */
internal fun heroSlide(it: TitleSummary, index: Int, d: TitleDetail?, t: ShellText): HeroSlide {
    val runtime = d?.runtimeMin?.takeIf { m -> m > 0 }?.let { m -> if (m >= 60) "${m / 60} h ${(m % 60).toString().padStart(2, '0')}" else "$m min" }
    val meta = listOfNotNull(it.year?.toString(), d?.genres?.take(2)?.joinToString(" · ")?.ifEmpty { null }, runtime)
    val cert = d?.certification?.takeIf { c -> c.isNotBlank() }?.let { c -> if (c.all { ch -> ch.isDigit() }) "-$c" else c }
    val score = it.rating?.takeIf { r -> r > 0 }
    return HeroSlide(
        key = "${it.type}:${it.id}",
        title = it.title,
        eyebrow = t.trendingRank(index + 1, it.type == MediaType.Series),
        meta = meta,
        cert = cert,
        score = score?.let(::formatScore),
        scoreValue = score,
        scoreLabel = score?.let(t::scoreLabel),
        scoreSubLabel = null,
        description = it.overview,
        backdropUrl = it.backdropUrl,
        logoUrl = it.logoUrl,
    )
}
