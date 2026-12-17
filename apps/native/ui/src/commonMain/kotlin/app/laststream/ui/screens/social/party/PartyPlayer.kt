package app.laststream.ui.screens.social.party

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.input.clearText
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.i18n.ForumStrings
import app.laststream.core.i18n.SocialStrings
import app.laststream.core.i18n.fill
import app.laststream.core.model.PARTY_REACTIONS
import app.laststream.core.model.PartyParticipant
import app.laststream.core.model.PartyReaction
import app.laststream.core.model.PartyReactionMode
import app.laststream.core.model.PartyState
import app.laststream.core.model.PlayRequest
import app.laststream.core.model.PrepStatus
import app.laststream.core.model.cleanChat
import app.laststream.core.model.expectedPosition
import app.laststream.core.repo.PartySession
import app.laststream.player.PlayerEngine
import app.laststream.player.PlayerState
import app.laststream.ui.design.LocalLsColors
import app.laststream.ui.design.LocalLsType
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonKind
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsChip
import app.laststream.ui.design.LsText
import app.laststream.ui.screens.player.LocalPlayerEngineFactory
import app.laststream.ui.screens.player.PlayerScreen
import app.laststream.ui.screens.social.SocialField
import kotlinx.coroutines.delay
import kotlin.math.abs
import kotlin.math.roundToLong

private const val SYNC_TICK_MS = 250L
private const val NOTICE_MS = 4_000L
private const val OVERLAY_CHAT_LINES = 5
private const val DRIFT_OK_MS = 350L

/** Résumé pur de l'état de synchronisation du salon pour l'indicateur superposé dans le lecteur. */
data class PartySyncSummary(val ok: Boolean, val label: String, val driftMs: Long)

/** Calcule l'état de synchronisation (vert si ≤ 350 ms et personne en tampon, orange sinon). */
fun computeSyncSummary(state: PartyState, driftMs: Long, fs: ForumStrings): PartySyncSummary {
    val buffering = state.waitingFor.isNotEmpty() || state.participants.any { it.status == PrepStatus.Buffering }
    val absDrift = abs(driftMs)
    return when {
        buffering -> PartySyncSummary(ok = false, label = fs.syncBuffering, driftMs = absDrift)
        absDrift <= DRIFT_OK_MS -> PartySyncSummary(ok = true, label = fs.synced, driftMs = absDrift)
        else -> PartySyncSummary(ok = false, label = fill(fs.syncDrift, "ms" to absDrift), driftMs = absDrift)
    }
}

/** Moteur créé par le lecteur, gardé pour la synchronisation. */
@Stable
class EngineHolder {
    var engine by mutableStateOf<PlayerEngine?>(null)
    var driftMs by mutableLongStateOf(0L)
}

/**
 * Lecture synchronisée du salon : le lecteur natif ([PlayerScreen], sources de chacun), dont on garde le moteur pour
 * partager pause, reprise et sauts ([PartySync]) ; par-dessus, l'indicateur de synchro/latence des invités, le panneau
 * de chat en direct et les réactions synchronisées superposables.
 */
@Composable
fun PartyPlayer(session: PartySession, request: PlayRequest) {
    val inner = LocalPlayerEngineFactory.current
    val holder = remember { EngineHolder() }
    val factory = remember(inner) { { inner().also { holder.engine = it } } }
    CompositionLocalProvider(LocalPlayerEngineFactory provides factory) {
        Box(Modifier.fillMaxSize()) {
            PlayerScreen(request)
            PartyOverlay(session, holder.driftMs)
        }
    }
    holder.engine?.let { PartySyncEffect(it, session) { drift -> holder.driftMs = drift } }
}

/** Relève le lecteur toutes les 250 ms : gestes locaux envoyés au salon, état du salon appliqué au lecteur. */
@Composable
private fun PartySyncEffect(engine: PlayerEngine, session: PartySession, onDrift: (Long) -> Unit) {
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
            state.playback?.let { pb -> onDrift(((cur.positionSec - expectedPosition(pb, now)) * 1000.0).roundToLong()) }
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

/** Superposition dans le lecteur : pastille synchro/latence, chat interactif repliable, événements et réactions. */
@Composable
private fun PartyOverlay(session: PartySession, driftMs: Long) {
    val s = SocialStrings.current
    val fs = ForumStrings.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val state by session.state.collectAsState()
    var notice by remember { mutableStateOf<String?>(null) }
    var chatOpen by remember { mutableStateOf(false) }
    var syncOpen by remember { mutableStateOf(false) }
    LaunchedEffect(state.lastNotice) {
        notice = state.lastNotice?.let { noticeText(it, s) } ?: return@LaunchedEffect
        delay(NOTICE_MS)
        notice = null
    }
    Box(Modifier.fillMaxSize().padding(20.dp)) {
        AnimatedVisibility(notice != null, Modifier.align(Alignment.TopCenter).padding(top = 56.dp), enter = fadeIn(), exit = fadeOut()) {
            LsText(
                notice.orEmpty(), Modifier.clip(RoundedCornerShape(999.dp)).background(colors.bg.copy(alpha = 0.82f)).padding(horizontal = 18.dp, vertical = 10.dp),
                style = type.toast, color = colors.onMedia, maxLines = 1,
            )
        }
        Column(Modifier.align(Alignment.TopEnd).padding(top = 12.dp), horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                PartySyncBadge(state, driftMs, syncOpen) { syncOpen = !syncOpen }
                LsButton(if (chatOpen) s.hideChat else s.showChat, { chatOpen = !chatOpen }, kind = LsButtonKind.Ghost, size = LsButtonSize.Small)
            }
            if (syncOpen) SyncGuestsPopover(state, driftMs)
            if (chatOpen) PlayerChatPanel(session, state)
        }
        if (!chatOpen) {
            Column(Modifier.align(Alignment.BottomStart).padding(bottom = 110.dp).widthIn(max = 420.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                state.chat.takeLast(OVERLAY_CHAT_LINES).forEach { line ->
                    Box(Modifier.clip(RoundedCornerShape(10.dp)).background(colors.bg.copy(alpha = 0.65f)).padding(horizontal = 10.dp, vertical = 6.dp)) {
                        ChatLineView(line, onMedia = true)
                    }
                }
            }
        }
        FloatingReactionsOverlay(state.reactions, state.settings.reactions, Modifier.align(Alignment.BottomEnd).padding(bottom = 110.dp))
    }
}

@Composable
private fun PartySyncBadge(state: PartyState, driftMs: Long, expanded: Boolean, onToggle: () -> Unit) {
    val fs = ForumStrings.current
    val summary = computeSyncSummary(state, driftMs, fs)
    val dotColor = if (summary.ok) Color(0xFF3DDC84) else Color(0xFFF5B942)
    val label = "${fill(fs.inRoomCount, "n" to state.participants.size)} · ${summary.label}"
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Box(Modifier.size(10.dp).clip(CircleShape).background(dotColor))
        LsChip(label, expanded, onToggle)
    }
}

@Composable
private fun SyncGuestsPopover(state: PartyState, driftMs: Long) {
    val s = SocialStrings.current
    val fs = ForumStrings.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val shape = RoundedCornerShape(14.dp)
    val latency = abs(state.clockOffsetMs).coerceAtLeast(abs(driftMs))
    Column(
        Modifier.widthIn(min = 240.dp, max = 320.dp).clip(shape).background(colors.bg.copy(alpha = 0.9f))
            .border(1.dp, colors.line, shape).padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        state.participants.forEach { p -> SyncParticipantLine(p, p.name == state.me, latency, s, fs) }
    }
}

@Composable
private fun SyncParticipantLine(p: PartyParticipant, me: Boolean, latencyMs: Long, s: SocialStrings, fs: ForumStrings) {
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
        LsText(participantLabel(p, me, s), style = type.bodySmall, color = colors.onMedia, maxLines = 1)
        val status = "${prepText(p, s)} · ${fill(fs.latencyMs, "ms" to latencyMs)}"
        LsText(status, style = type.cardMeta, color = if (p.status == PrepStatus.Buffering) Color(0xFFF5B942) else colors.accent, maxLines = 1)
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PlayerChatPanel(session: PartySession, state: PartyState) {
    val s = SocialStrings.current
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val shape = RoundedCornerShape(16.dp)
    val draft = rememberTextFieldState()
    val send = { cleanChat(draft.text.toString())?.let { session.sendChat(it); draft.clearText() }; Unit }
    Column(
        Modifier.widthIn(min = 280.dp, max = 360.dp).clip(shape).background(colors.bg.copy(alpha = 0.88f))
            .border(1.dp, colors.line, shape).padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        val lines = state.chat.takeLast(OVERLAY_CHAT_LINES)
        if (lines.isEmpty()) LsText(s.noMessage, style = type.bodySmall, color = colors.dim)
        lines.forEach { ChatLineView(it, onMedia = true) }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            PARTY_REACTIONS.take(6).forEach { emoji -> LsChip(emoji, false, { session.react(emoji) }) }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            SocialField(draft, s.writeToRoom, Modifier.weight(1f), onSubmit = send)
            LsButton(s.send, send, size = LsButtonSize.Small)
        }
    }
}

@Composable
private fun FloatingReactionsOverlay(reactions: List<PartyReaction>, mode: PartyReactionMode, modifier: Modifier = Modifier) {
    if (mode == PartyReactionMode.Off || reactions.isEmpty()) return
    val colors = LocalLsColors.current
    val type = LocalLsType.current
    val emojiSize = if (mode == PartyReactionMode.Discreet) 18.sp else 26.sp
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        reactions.takeLast(6).forEach { r ->
            Row(
                Modifier.clip(RoundedCornerShape(999.dp)).background(colors.bg.copy(alpha = 0.72f)).padding(horizontal = 8.dp, vertical = 4.dp),
                horizontalArrangement = Arrangement.spacedBy(4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                LsText(r.by.take(10), style = type.cardMeta, color = colors.onMedia.copy(alpha = 0.85f), maxLines = 1)
                LsText(r.emoji, style = type.body15.copy(fontSize = emojiSize))
            }
        }
    }
}
