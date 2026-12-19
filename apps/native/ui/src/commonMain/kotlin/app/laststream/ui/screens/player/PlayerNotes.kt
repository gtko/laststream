package app.laststream.ui.screens.player

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.laststream.core.model.CinemaElement
import app.laststream.core.model.Friend
import app.laststream.core.model.FriendNote
import app.laststream.core.model.FriendsSnapshot
import app.laststream.core.model.HeatBar
import app.laststream.core.model.HeatRules
import app.laststream.core.model.NoteTarget
import app.laststream.core.model.PlayRequest
import app.laststream.core.repo.AppGraph
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch

/** Titre visé par les notes : seulement un titre TMDB (id numérique), comme le web (pas de notes sur un titre d'addon). */
internal fun noteTargetOf(req: PlayRequest): NoteTarget? =
    req.title.id.takeIf { id -> id.isNotEmpty() && id.all { it.isDigit() } }?.let { NoteTarget(req.title.type, it, req.season, req.episode) }

/**
 * Réactions et notes horodatées de la séance (sessionSocial.ts du web) : chargées au lancement, marqueurs sur la barre,
 * bulle quand la lecture franchit la note d'un ami, saisie « Réagir ici » (emoji ou texte), envoi aussi en message.
 */
@Stable
internal class PlayerNotes(private val graph: AppGraph, private val scope: CoroutineScope) {
    var notes by mutableStateOf<List<FriendNote>>(emptyList()); private set
    /** Notes franchies, montrées 4 s en bulle (`.lp-nf`). */
    var flash by mutableStateOf<List<FriendNote>>(emptyList()); private set
    var target by mutableStateOf<NoteTarget?>(null); private set
    /** Carte de chaleur des réactions du titre (`/notes/heatmap`), au-dessus de la barre. */
    var heat by mutableStateOf<List<HeatBar>>(emptyList()); private set
    /** Mode cinéma de la séance : masque bulles, notes, marqueurs… */
    val cinema = PlayerCinema()
    private val fired = mutableSetOf<String>()
    private var last = Double.NaN
    private var flashJob: Job? = null

    val available: Boolean get() = target != null
    private val mePid: String? get() = graph.social.me.value?.pid

    fun onLoad(req: PlayRequest) {
        val t = noteTargetOf(req)
        if (t == target && notes.isNotEmpty()) return
        target = t
        fired.clear()
        notes = emptyList()
        last = Double.NaN
        heat = emptyList()
        if (t != null) scope.launch { notes = runCatching { graph.social.notes.notes(t) }.getOrDefault(emptyList()) }
        loadHeat()
    }

    private fun loadHeat() {
        val t = target ?: return
        scope.launch { heat = HeatRules.bars(runCatching { graph.social.notes.heatmap(t) }.getOrDefault(emptyList())) }
    }

    /** Marqueurs de la barre et carte de chaleur (masqués par le mode cinéma). */
    fun markers(): List<FriendNote> = if (cinema.hides(CinemaElement.Markers)) emptyList() else notes
    fun heatBars(): List<HeatBar> = if (cinema.hides(CinemaElement.Markers)) emptyList() else heat
    /** Bulles des notes franchies (masquées par le mode cinéma). */
    fun flashes(): List<FriendNote> = if (cinema.hides(CinemaElement.Notes)) emptyList() else flash

    /** Position de lecture : bulle pour les notes d'amis franchies. */
    fun onPosition(pos: Double, durationSec: Double = 0.0) {
        cinema.tick(pos, durationSec)
        val hits = NotesLogic.crossing(last, pos, notes, fired, mePid)
        last = pos
        if (hits.isEmpty()) return
        fired += hits.map { it.id }
        flash = hits.takeLast(3)
        flashJob?.cancel()
        flashJob = scope.launch { delay(FLASH_MS); flash = emptyList() }
    }

    /** Amis et foyer (présence, titre regardé) pour la puce « regarde aussi ». */
    val friends: StateFlow<FriendsSnapshot> get() = graph.social.friends

    /** Amis sur le même titre (puce « regarde aussi »), sauf si le mode cinéma masque leur présence. */
    fun watchers(circle: List<Friend>, durationSec: Double): List<WatchPeer> =
        if (cinema.hides(CinemaElement.FriendsPresence)) emptyList() else WatchChipLogic.peers(circle, target, durationSec)

    /** Ami à qui proposer d'envoyer aussi la réaction : celui qui regarde le même titre, sinon aucun. */
    fun watchingFriend(): Friend? {
        val t = target ?: return null
        return graph.social.friends.value.circle.firstOrNull { f -> f.isWatching && f.watching?.title?.id == t.tmdbId }
    }

    /** Pose une réaction à [pos] ; [alsoTo] : pid d'un ami à qui l'envoyer aussi en message. */
    fun post(pos: Double, emoji: Boolean, body: String, alsoTo: String?, done: (Boolean) -> Unit) {
        val t = target ?: return done(false)
        scope.launch {
            val r = graph.social.notes.post(t, pos, emoji, body)
            r.onSuccess { n ->
                notes = NotesLogic.upsert(notes, listOf(n))
                loadHeat()
                if (alsoTo != null) runCatching { graph.social.messages.sendMessage("dm:$alsoTo", "${n.body} · ${app.laststream.ui.screens.detail.EndTime.clock(pos)}") }
            }
            done(r.isSuccess)
        }
    }

    fun delete(id: String) {
        scope.launch { graph.social.notes.delete(id).onSuccess { notes = notes.filter { it.id != id }; loadHeat() } }
    }

    fun isMine(n: FriendNote): Boolean = n.authorPid != null && n.authorPid == mePid

    companion object {
        const val FLASH_MS = 4_000L
    }
}
