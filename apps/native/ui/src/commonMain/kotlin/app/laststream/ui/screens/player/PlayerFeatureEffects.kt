package app.laststream.ui.screens.player

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.laststream.core.api.systemNowMillis
import app.laststream.core.i18n.PlayerTexts
import app.laststream.player.PlayerState
import app.laststream.ui.screens.discover.localOffset
import app.laststream.ui.screens.discover.wallClockMs
import app.laststream.ui.nav.LocalAppGraph
import app.laststream.ui.nav.LocalNavigator
import app.laststream.ui.nav.Route
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map

/**
 * Effets du lecteur complet pendant la lecture : règles de langue dès que les pistes sont connues, repères et chapitres
 * recalculés (durée, chapitres du fichier, répliques), saut automatique de l'intro, détection des blocages (source suivante).
 */
@Composable
internal fun PlayerFeatureEffects(session: PlayerSession, extras: PlayerExtras, subs: SubtitleTools, toast: (String) -> Unit) {
    val engine = session.engine
    LaunchedEffect(engine) {
        val changes = MediaChanges(extras, subs)
        engine.state.collect { s ->
            changes.apply(s)
            if (s.started && !s.paused && session.phase == PlayerPhase.Playing) {
                if (extras.who.analyzedAt != null) extras.who.reset()
                autoSkip(extras, s.positionSec, toast)
            }
        }
    }
    WhoPauseEffect(session, extras)
    WhoWarmEffect(session, extras)
    StallEffect(session)
}

/** L'état arrive à chaque image : pistes, repères et chapitres ne sont recalculés que lorsqu'ils changent. */
private class MediaChanges(private val extras: PlayerExtras, private val subs: SubtitleTools) {
    private var tracks: List<*>? = null
    private var media: Triple<Double, List<*>, Int>? = null

    fun apply(s: PlayerState) {
        if (s.tracks != tracks) {
            tracks = s.tracks
            subs.onTracks(s.tracks)
        }
        val cues = subs.main?.cues.orEmpty()
        val now = Triple(s.durationSec, s.chapters, cues.size)
        if (now == media) return
        media = now
        extras.onMedia(s.durationSec, s.chapters, cues)
    }
}

@Composable
private fun WhoPauseEffect(session: PlayerSession, extras: PlayerExtras) {
    val engine = session.engine
    // Déclenchement automatique de « Qui est à l'écran ? » après 300 ms de pause tenue (parité sessionWho.ts AUTO_DELAY_MS).
    LaunchedEffect(engine, session) {
        engine.state
            .map { s -> Pair(s.started && s.paused, (s.positionSec * 2.0).toLong()) }
            .distinctUntilChanged()
            .collectLatest { (pausedNow, _) ->
                if (!pausedNow) return@collectLatest
                delay(WhoController.AUTO_PAUSE_DELAY_MS)
                val cur = engine.state.value
                if (cur.started && cur.paused && session.phase == PlayerPhase.Playing) {
                    extras.who.analyze(session.request, extras.genres, extras.cast, cur.positionSec)
                }
            }
    }
}

/** Portraits du casting préparés pendant la lecture, sauf sur un appareil modeste (le processeur reste au lecteur). */
@Composable
private fun WhoWarmEffect(session: PlayerSession, extras: PlayerExtras) {
    LaunchedEffect(session, extras.cast) {
        if (session.lowEnd || extras.cast.isEmpty()) return@LaunchedEffect
        delay(WhoController.WARM_AFTER_MS)
        extras.who.warm(session.request, extras.genres, extras.cast)
    }
}

private fun autoSkip(extras: PlayerExtras, positionSec: Double, toast: (String) -> Unit) {
    val seg = extras.autoSkipAt(positionSec, extras.autoSkip, extras.autoSkip) ?: return
    extras.skip(seg)
    toast(SkipLogic.label(seg).removeSuffix(" ?"))
}

@Composable
private fun StallEffect(session: PlayerSession) {
    val engine = session.engine
    // Blocage : chargement trop long ou mémoire tampon interminable → source suivante (s'il y en a une).
    LaunchedEffect(engine) {
        var since: Long? = null
        while (true) {
            delay(1_000)
            val s = engine.state.value
            val waiting = session.phase == PlayerPhase.Loading || (session.phase == PlayerPhase.Playing && s.buffering && !s.paused)
            since = if (waiting) since ?: systemNowMillis() else null
            if (StallWatch.stalled(s.started, since, systemNowMillis()) && session.hasAlternative()) {
                since = null
                session.onError(PlayerTexts.current.sourceStalled)
            }
        }
    }
}

/**
 * Bouton « Passer l'intro » et carte « Épisode suivant » (en bas à droite, au-dessus des commandes), sous-titres karaoké.
 * Lisent la position au plus près (états dérivés : recomposés seulement quand ce qui s'affiche change).
 */
@Composable
internal fun BoxScope.SkipAndNextLayer(
    ps: State<PlayerState>,
    session: PlayerSession,
    extras: PlayerExtras,
    subs: SubtitleTools,
    autoNext: Boolean,
    remote: Boolean,
    onSkipFocus: (Boolean) -> Unit,
) {
    val skip by remember { derivedStateOf { SkipLogic.active(extras.segments, ps.value.positionSec) } }
    val late = rememberLateReminder(ps, session, extras, autoNext)
    val card by remember(autoNext, late) { derivedStateOf { nextCard(ps.value, session, extras, autoNext && late == null) } }
    var dismissed by remember(session.request) { mutableStateOf(false) }
    SensitiveAndKaraokeLayer(ps, session, extras, subs)
    val bottom = Modifier.align(Alignment.BottomEnd).padding(end = 48.dp, bottom = 132.dp)
    val s = skip
    val cardShown = card.show && !dismissed
    AnimatedVisibility(s != null && !cardShown, bottom, enter = fadeIn(tween(200)) + slideInHorizontally(tween(200)) { it / 4 }, exit = fadeOut(tween(150))) {
        if (s != null) SkipButton(s, { extras.skip(s) }, onSkipFocus, grabFocus = remote)
    }
    val next = session.nextEpisode
    AnimatedVisibility(cardShown && next != null, bottom, enter = fadeIn(tween(260)) + slideInHorizontally(tween(260)) { it / 4 }, exit = fadeOut(tween(200)) + slideOutHorizontally(tween(200)) { it / 4 }) {
        if (next != null) NextEpisodeCard(next, card, late, { session.playNext() }, { dismissed = true })
    }
    LaunchedEffect(card.countdown, dismissed) {
        if (card.countdown == 0 && !dismissed) session.playNext()
    }
}

private fun nextCard(s: PlayerState, session: PlayerSession, extras: PlayerExtras, auto: Boolean) =
    SkipLogic.nextCard(extras.segments, s.positionSec, s.durationSec, session.nextEpisode != null, auto)

/** Rappel « il est tard », demandé une fois à l'arrivée du générique : la carte ne change pas de question pendant qu'elle s'affiche. */
@Composable
private fun rememberLateReminder(ps: State<PlayerState>, session: PlayerSession, extras: PlayerExtras, autoNext: Boolean): LateReminder? {
    val credits by remember { derivedStateOf { nextCard(ps.value, session, extras, false).show } }
    return remember(credits, session.nextEpisode) {
        if (autoNext && credits) wallClockMs().let { session.lateReminder(it, localOffset(it)) } else null
    }
}

@Composable
private fun BoxScope.SensitiveAndKaraokeLayer(
    ps: State<PlayerState>,
    session: PlayerSession,
    extras: PlayerExtras,
    subs: SubtitleTools,
) {
    val graph = LocalAppGraph.current
    val nav = LocalNavigator.current
    val notebook = remember(graph) { WordsNotebookRepository(graph.settings) }
    val karaoke by remember {
        derivedStateOf { subs.karaokeLine(ps.value.positionSec)?.let { it.copy(partial = if (it.partial > 0.3f) 1f else 0f) } }
    }
    var revealedUntil by remember(session.request) { mutableStateOf(0.0) }
    val sensitive by remember {
        derivedStateOf {
            val pos = ps.value.positionSec
            if (pos < revealedUntil) SensitiveDecision.Clear
            else SensitiveSceneFilter.evaluate(pos, extras.sensitiveSegments, extras.sensitiveLevel)
        }
    }
    SensitiveSceneBanner(
        decision = sensitive,
        onSkip = { sensitive.skipToSec?.let(session.engine::seek) },
        onRevealOnce = { revealedUntil = sensitive.skipToSec ?: (ps.value.positionSec + 10.0) },
    )
    KaraokeSubtitleBar(
        line = karaoke,
        lang = subs.main?.lang.orEmpty().ifBlank { "en" },
        title = session.request.title.title,
        mediaKey = session.request.title.id,
        timeSec = ps.value.positionSec,
        notebook = notebook,
        onWordClick = { if (!session.engine.state.value.paused) session.engine.setPaused(true) },
        onOpenNotebook = { nav.go(Route.Words) },
        modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = 120.dp, start = 40.dp, end = 40.dp),
    )
}
