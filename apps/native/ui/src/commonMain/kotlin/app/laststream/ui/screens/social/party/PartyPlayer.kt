package app.laststream.ui.screens.social.party

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.SocialStrings
import app.laststream.core.model.PartyReactionMode
import app.laststream.core.model.PlayRequest
import app.laststream.core.repo.PartySession
import app.laststream.player.PlayerEngine
import app.laststream.player.PlayerState
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsText
import app.laststream.ui.screens.player.LocalPlayerEngineFactory
import app.laststream.ui.screens.player.PlayerScreen
import kotlinx.coroutines.delay

/** Cadence de la synchronisation (relevé du lecteur, corrections). */
private const val SYNC_TICK_MS = 250L

/** Durée d'affichage d'un événement du salon (« Camille a mis en pause »). */
private const val NOTICE_MS = 4_000L

/** Lignes de discussion visibles par-dessus la vidéo. */
private const val OVERLAY_CHAT_LINES = 4

/** Moteur créé par le lecteur, gardé pour la synchronisation. */
@Stable
class EngineHolder {
    var engine by mutableStateOf<PlayerEngine?>(null)
}

/**
 * Lecture synchronisée du salon : le lecteur natif ([PlayerScreen], sources de chacun), dont on garde le moteur pour
 * partager pause, reprise et sauts ([PartySync]) ; par-dessus, les événements du salon, les réactions et les derniers
 * messages. Prêt est déclaré au salon dès la première image.
 */
@Composable
fun PartyPlayer(session: PartySession, request: PlayRequest) {
    val inner = LocalPlayerEngineFactory.current
    val holder = remember { EngineHolder() }
    val factory = remember(inner) { { inner().also { holder.engine = it } } }
    CompositionLocalProvider(LocalPlayerEngineFactory provides factory) {
        Box(Modifier.fillMaxSize()) {
            PlayerScreen(request)
            PartyOverlay(session)
        }
    }
    holder.engine?.let { PartySyncEffect(it, session) }
}

/** Relève le lecteur toutes les 250 ms : gestes locaux envoyés au salon, état du salon appliqué au lecteur. */
@Composable
private fun PartySyncEffect(engine: PlayerEngine, session: PartySession) {
    LaunchedEffect(engine, session) {
        val sync = PartySync()
        var prev: PlayerState = engine.state.value
        var prevAt = session.serverNow()
        var announced = false
        while (true) {
            delay(SYNC_TICK_MS)
            val cur = engine.state.value
            val now = session.serverNow()
            if (cur.started && !announced) {
                announced = true
                session.setReady(true)
            }
            val state = session.state.value
            sync.local(prev, cur, now - prevAt, now)?.let { intent -> if (state.canControl) send(session, intent) }
            sync.remote(state.playback, now, cur, now).forEach { apply(engine, it) }
            prev = engine.state.value
            prevAt = now
        }
    }
}

private fun send(session: PartySession, intent: LocalIntent) = when (intent) {
    is LocalIntent.Play -> session.play(intent.pos)
    is LocalIntent.Pause -> session.pause(intent.pos)
    is LocalIntent.Seek -> session.seek(intent.pos)
}

private fun apply(engine: PlayerEngine, cmd: SyncCommand) = when (cmd) {
    is SyncCommand.SetPaused -> engine.setPaused(cmd.paused)
    is SyncCommand.Seek -> engine.seek(cmd.to)
    is SyncCommand.Speed -> engine.setSpeed(cmd.rate)
}

/** Par-dessus la vidéo, sans prendre le focus : dernier événement, réactions, derniers messages. */
@Composable
private fun PartyOverlay(session: PartySession) {
    val s = SocialStrings.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val state by session.state.collectAsState()
    var notice by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(state.lastNotice) {
        notice = state.lastNotice?.let { noticeText(it, s) } ?: return@LaunchedEffect
        delay(NOTICE_MS)
        notice = null
    }
    Box(Modifier.fillMaxSize().padding(24.dp)) {
        AnimatedVisibility(notice != null, Modifier.align(Alignment.TopCenter).padding(top = 64.dp), enter = fadeIn(), exit = fadeOut()) {
            LsText(
                notice.orEmpty(), Modifier.clip(RoundedCornerShape(999.dp)).background(colors.bg.copy(alpha = 0.82f)).padding(horizontal = 18.dp, vertical = 10.dp),
                style = type.toast, color = colors.onMedia, maxLines = 1,
            )
        }
        Column(Modifier.align(Alignment.BottomStart).padding(bottom = 120.dp).widthIn(max = 420.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            state.chat.takeLast(OVERLAY_CHAT_LINES).forEach { line ->
                Box(Modifier.clip(RoundedCornerShape(10.dp)).background(colors.bg.copy(alpha = 0.6f)).padding(horizontal = 10.dp, vertical = 6.dp)) {
                    ChatLineView(line, onMedia = true)
                }
            }
        }
        if (state.settings.reactions != PartyReactionMode.Off) {
            Row(Modifier.align(Alignment.BottomEnd).padding(bottom = 120.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                state.reactions.takeLast(6).forEach { r -> LsText(r.emoji, style = type.body15.copy(fontSize = 30.sp)) }
            }
        }
    }
}
