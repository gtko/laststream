package app.laststream.ui.screens.player

import app.laststream.ui.design.navLeaf
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.clearText
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.laststream.core.model.CinemaElement
import app.laststream.core.model.FriendNote
import app.laststream.core.model.HeatBar
import app.laststream.core.model.HeatRules
import app.laststream.core.model.PlayRequest
import app.laststream.core.repo.AppGraph
import app.laststream.ui.design.Ls
import app.laststream.ui.design.LsButton
import app.laststream.ui.design.LsButtonSize
import app.laststream.ui.design.LsText
import app.laststream.ui.design.lsClickable
import app.laststream.ui.design.rememberLsInteraction
import app.laststream.ui.screens.detail.EndTime
import app.laststream.ui.screens.detail.tx
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/** Groupe de notes proches sur la barre de lecture (`NoteCluster` de `notesTimeline.ts`). */
@Immutable
data class NoteCluster(val pct: Float, val notes: List<FriendNote>)

/** Logique pure des notes horodatées sur la timeline (`apps/web/src/player/notesTimeline.ts`). */
object NotesTimelineLogic {
    const val MAX_JUMP = 3.0
    const val REWIND_MIN = 0.5
    const val CLUSTER_GAP_PCT = 1.0f
    const val NOTE_MAX = 140

    val QUICK_EMOJIS = listOf("😂", "🔥", "😱", "❤️", "🤯", "😭", "👏")
    val MORE_EMOJIS = listOf("👍", "😮", "😢", "🥹", "😍", "🙌", "💀", "🍿")

    fun uniqueSorted(notes: List<FriendNote>): List<FriendNote> {
        val byId = LinkedHashMap<String, FriendNote>()
        for (n in notes) if (!byId.containsKey(n.id)) byId[n.id] = n
        return byId.values.sortedBy { it.positionSec }
    }

    fun upsert(list: List<FriendNote>, incoming: List<FriendNote>): List<FriendNote> {
        val byId = LinkedHashMap<String, FriendNote>()
        for (n in list) byId[n.id] = n
        for (n in incoming) byId[n.id] = n
        return byId.values.sortedBy { it.positionSec }
    }

    /** Notes franchies en lecture normale (`prevPos < pos <= curPos`, hors seek > MAX_JUMP). */
    fun crossing(prevPos: Double, curPos: Double, notes: List<FriendNote>, fired: Set<String> = emptySet()): List<FriendNote> {
        if (!prevPos.isFinite() || !curPos.isFinite()) return emptyList()
        val step = curPos - prevPos
        if (step <= 0.0 || step > MAX_JUMP) return emptyList()
        return uniqueSorted(notes).filter { it.positionSec > prevPos && it.positionSec <= curPos && it.id !in fired }
    }

    /** Ids relâchés lors d'un retour en arrière d'au moins [REWIND_MIN] s. */
    fun rearmed(prevPos: Double, curPos: Double, notes: List<FriendNote>): Set<String> {
        if (!prevPos.isFinite() || !curPos.isFinite() || prevPos - curPos < REWIND_MIN) return emptySet()
        return uniqueSorted(notes).filter { it.positionSec > curPos && it.positionSec <= prevPos }.map { it.id }.toSet()
    }

    /** Position en % (0..100), ou null si hors de la vidéo. */
    fun markerPct(pos: Double, duration: Double): Float? {
        if (!pos.isFinite() || !duration.isFinite() || duration <= 0.0) return null
        if (pos < 0.0 || pos > duration + 1.0) return null
        return ((pos / duration) * 100.0).toFloat().coerceIn(0f, 100f)
    }

    /** Regroupe les notes espacées de moins de [gapPct] % sur la barre. */
    fun cluster(notes: List<FriendNote>, duration: Double, gapPct: Float = CLUSTER_GAP_PCT): List<NoteCluster> {
        val placed = uniqueSorted(notes).mapNotNull { n -> markerPct(n.positionSec, duration)?.let { it to n } }
        val groups = mutableListOf<Triple<Float, Float, MutableList<FriendNote>>>()
        for ((pct, note) in placed) {
            val cur = groups.lastOrNull()
            if (cur != null && pct - cur.second <= gapPct) {
                cur.third.add(note)
                groups[groups.lastIndex] = Triple(cur.first + pct, pct, cur.third)
            } else {
                groups.add(Triple(pct, pct, mutableListOf(note)))
            }
        }
        return groups.map { (sum, _, list) -> NoteCluster(sum / list.size, list) }
    }

    fun validateText(raw: String): String? {
        val clean = raw.trim()
        return if (clean.isEmpty() || clean.length > NOTE_MAX) null else clean
    }

    fun isFuture(notePos: Double, currentPos: Double, antiSpoiler: Boolean): Boolean =
        antiSpoiler && notePos.isFinite() && currentPos.isFinite() && notePos > currentPos + 1.0

    fun parseHexColor(hex: String, fallback: Color): Color {
        val s = hex.trim().removePrefix("#")
        val value = when (s.length) {
            6 -> s.toLongOrNull(16)?.let { 0xFF000000L or it }
            8 -> s.toLongOrNull(16)
            else -> null
        } ?: return fallback
        return Color(value)
    }
}

/** Contrôleur des notes horodatées et de leur carte de chaleur pour la session de lecture courante. */
@Stable
internal class PlayerNotesController(
    private val graph: AppGraph,
    private val scope: CoroutineScope,
    val reactions: ReactionController,
    private val cinema: PlayerCinema,
) {
    var notes by mutableStateOf<List<FriendNote>>(emptyList()); private set
    var antiSpoiler by mutableStateOf(true); private set

    private val fired = mutableSetOf<String>()
    private var lastPos = Double.NaN

    /** Notes marquées sur la barre et carte de chaleur, vides quand le mode cinéma les masque. */
    fun markers(): List<FriendNote> = if (cinema.hides(CinemaElement.Markers)) emptyList() else notes
    fun heatBars(durationSec: Double): List<HeatBar> = HeatRules.bars(HeatRules.buckets(markers().map { it.positionSec }, durationSec))

    fun load(request: PlayRequest) {
        fired.clear()
        lastPos = Double.NaN
        scope.launch {
            notes = runCatching { graph.social.notes.mediaNotes(request) }.getOrDefault(emptyList())
        }
    }

    fun onTick(positionSec: Double) {
        val prev = lastPos
        lastPos = positionSec
        if (!prev.isFinite() || cinema.hides(CinemaElement.Notes)) return
        val released = NotesTimelineLogic.rearmed(prev, positionSec, notes)
        if (released.isNotEmpty()) fired.removeAll(released)
        val crossed = NotesTimelineLogic.crossing(prev, positionSec, notes, fired)
        for (n in crossed) {
            fired.add(n.id)
            if (n.emoji) reactions.pushEmoji(n.body, n.authorName)
            else reactions.pushTextFlash(n.authorName, n.authorColor, n.body)
        }
    }

    fun post(request: PlayRequest, positionSec: Double, emoji: Boolean, body: String, onDone: (Boolean) -> Unit = {}) {
        val author = graph.social.me.value?.handle?.name ?: tx("Moi", "Me")
        val color = graph.social.me.value?.avatarColor ?: "#FF5A36"
        if (!cinema.hides(CinemaElement.Notes)) {
            if (emoji) reactions.pushEmoji(body, author)
            else reactions.pushTextFlash(author, color, body)
        }
        scope.launch {
            graph.social.notes.postNote(request, positionSec, emoji, body)
                .onSuccess { created ->
                    fired.add(created.id)
                    notes = NotesTimelineLogic.upsert(notes, listOf(created))
                    onDone(true)
                }
                .onFailure { onDone(false) }
        }
    }

    fun delete(id: String, onDone: (Boolean) -> Unit = {}) {
        scope.launch {
            graph.social.notes.deleteNote(id)
                .onSuccess {
                    notes = notes.filterNot { it.id == id }
                    onDone(true)
                }
                .onFailure { onDone(false) }
        }
    }
}

/**
 * Popover « Réagir ici » (`createReactPanel` dans `notesView.ts`) :
 * rangée d'emojis rapides + bouton « + » + champ note texte (140 car. max) + « Poser ».
 */
@Composable
internal fun BoxScope.ReactPopover(
    positionSec: Double,
    onPickEmoji: (String) -> Unit,
    onPostText: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    val colors = Ls.colors
    var expanded by remember { mutableStateOf(false) }
    val state = remember { TextFieldState() }
    val validText = NotesTimelineLogic.validateText(state.text.toString())

    Column(
        Modifier
            .align(Alignment.BottomEnd)
            .padding(end = 56.dp, bottom = 122.dp)
            .widthIn(min = 340.dp, max = 400.dp)
            .clip(RoundedCornerShape(16.dp))
            .background(Color(0xF7110F18))
            .border(1.dp, colors.line2, RoundedCornerShape(16.dp))
            .onPreviewKeyEvent { ev ->
                if (ev.type == KeyEventType.KeyDown && ev.key == Key.Escape) {
                    onDismiss(); true
                } else false
            }
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            LsText(
                tx("Réagir à ${EndTime.clock(positionSec)}", "React at ${EndTime.clock(positionSec)}"),
                style = Ls.type.body15.copy(fontSize = 13.5.sp, fontWeight = FontWeight.Bold),
                color = colors.text,
            )
            LsText(tx("Visible : amis", "Visible: friends"), style = Ls.type.cardMeta.copy(fontSize = 12.sp), color = colors.dim)
        }
        EmojiPickRow(NotesTimelineLogic.QUICK_EMOJIS, expanded, { expanded = !expanded }, onPickEmoji)
        if (expanded) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                NotesTimelineLogic.MORE_EMOJIS.forEach { emoji ->
                    EmojiTile(emoji) { onPickEmoji(emoji) }
                }
            }
        }
        ReactNoteInputRow(state, validText != null) {
            val clean = NotesTimelineLogic.validateText(state.text.toString()) ?: return@ReactNoteInputRow
            state.clearText()
            onPostText(clean)
        }
    }
}

@Composable
private fun EmojiPickRow(emojis: List<String>, expanded: Boolean, onToggleMore: () -> Unit, onPick: (String) -> Unit) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(5.dp), verticalAlignment = Alignment.CenterVertically) {
        emojis.forEach { emoji -> EmojiTile(emoji) { onPick(emoji) } }
        EmojiTile(if (expanded) "−" else "+", small = true, onClick = onToggleMore)
    }
}

@Composable
private fun EmojiTile(text: String, small: Boolean = false, onClick: () -> Unit) {
    val colors = Ls.colors
    val i = rememberLsInteraction()
    val lit = i.state.hoverVisible || i.state.ringVisible
    Box(
        Modifier
            .size(40.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(if (lit) colors.onMedia.copy(alpha = 0.18f) else colors.onMedia.copy(alpha = 0.08f))
            .border(1.dp, if (lit) colors.accent else colors.line, RoundedCornerShape(10.dp))
            .lsClickable(i, onClick, label = tx("Réagir avec $text", "React with $text")),
        contentAlignment = Alignment.Center,
    ) {
        LsText(text, style = Ls.type.body15.copy(fontSize = if (small) 17.sp else 21.sp, fontWeight = FontWeight.Bold), color = colors.text)
    }
}

@Composable
private fun ReactNoteInputRow(state: TextFieldState, canSend: Boolean, onSend: () -> Unit) {
    val colors = Ls.colors
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(
            Modifier
                .weight(1f)
                .height(40.dp)
                .clip(RoundedCornerShape(10.dp))
                .background(colors.bg)
                .border(1.dp, colors.line2, RoundedCornerShape(10.dp))
                .padding(horizontal = 10.dp),
            contentAlignment = Alignment.CenterStart,
        ) {
            if (state.text.isEmpty()) {
                LsText(tx("Une note à ce moment… (140)", "A note at this moment… (140)"), style = Ls.type.cardMeta.copy(fontSize = 13.sp), color = colors.dim, maxLines = 1)
            }
            BasicTextField(
                state = state,
                modifier = Modifier.navLeaf().fillMaxWidth().onPreviewKeyEvent { ev ->
                    if (ev.type == KeyEventType.KeyDown && ev.key == Key.Enter && canSend) { onSend(); true } else false
                },
                textStyle = Ls.type.body15.copy(fontSize = 13.5.sp, color = colors.text),
                cursorBrush = SolidColor(colors.accent),
            )
        }
        LsText("${state.text.length}/${NotesTimelineLogic.NOTE_MAX}", style = Ls.type.contLeft.copy(fontSize = 11.sp), color = colors.dim)
        LsButton(tx("Poser", "Post"), onSend, enabled = canSend, size = LsButtonSize.Small)
    }
}
