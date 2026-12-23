package app.laststream.core.demo

import app.laststream.core.model.*
import app.laststream.core.repo.PartyRepository
import app.laststream.core.repo.PartySession
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/** Salon de démonstration ouvert par une soirée ou un message d'invitation. */
const val DEMO_ROOM_ID = "demoRoomPublic01xx"

/** Salons de démonstration : l'annuaire, la création et une séance simulée en local (aucun réseau). */
class DemoPartyRepository(private val titles: List<TitleSummary>, private val clock: () -> Long) : PartyRepository {
    override val shareBase: String = "https://app.laststream.app"

    private val rooms = mutableListOf(
        PartyRoom(DEMO_ROOM_ID, titles[2 % titles.size].title, "Hugo", PartyMedia(MediaType.Movie, titles[2 % titles.size].id), PartyVisibility.Public, participants = 3, maxParticipants = 8, language = "fr"),
        PartyRoom("demoRoomPublic02xx", titles[3 % titles.size].title, "Alex", PartyMedia(MediaType.Movie, titles[3 % titles.size].id), PartyVisibility.Public, participants = 5, maxParticipants = 20, language = "en"),
    )

    override suspend fun publicRooms(): List<PartyRoom> = rooms.filter { it.visibility == PartyVisibility.Public }

    override suspend fun room(id: String): PartyRoom = rooms.firstOrNull { it.id == id } ?: throw NoSuchElementException("room_not_found")

    override suspend fun createRoom(party: NewParty): Result<PartyRoom> {
        val id = "demoRoom" + (rooms.size + 1).toString().padStart(10, '0')
        val room = PartyRoom(
            id, party.title.title, "Démo", PartyMedia(party.title.type, party.title.id, party.title.imdbId, party.season, party.episode),
            party.visibility, posterUrl = party.title.posterUrl, participants = 1, createdAt = clock(),
        )
        rooms += room
        return Result.success(room)
    }

    override suspend fun createInviteLink(roomId: String): Result<String> = Result.success(guestLinkOf(shareBase, roomId, "demo-token-$roomId"))

    override suspend fun inviteFriend(roomId: String, pid: String): Result<Unit> = Result.success(Unit)

    override suspend fun endRoom(roomId: String): Result<Unit> {
        rooms.removeAll { it.id == roomId }
        return Result.success(Unit)
    }

    override suspend fun openSession(roomId: String): Result<PartySession> {
        val room = rooms.firstOrNull { it.id == roomId } ?: return Result.failure(NoSuchElementException("room_not_found"))
        return Result.success(DemoPartySession(room, clock))
    }
}

/** Séance simulée : l'hôte est le profil de démonstration, deux amis attendent ; tout s'applique tout de suite. */
class DemoPartySession(room: PartyRoom, private val clock: () -> Long) : PartySession {
    override val roomId: String = room.id
    private val mutable = MutableStateFlow(
        reduceParty(
            PartyState(room.id),
            PartyEvent.Welcome(
                me = "Démo", room = room, playback = PartyPlayback(false, 0.0, clock(), 1),
                participants = listOf(
                    PartyParticipant("Démo", "#7C5CFF", host = true),
                    PartyParticipant("Camille", "#7C5CFF", ready = true, status = PrepStatus.Ready),
                    PartyParticipant("Hugo", "#19C3A6"),
                ),
                chat = listOf(PartyChatLine("c0", "Camille", "Je suis prête 🍿", clock())),
            ),
        ),
    )
    override val state: StateFlow<PartyState> = mutable.asStateFlow()
    private var seq = 1

    override fun serverNow(): Long = clock()

    private fun apply(e: PartyEvent) {
        mutable.value = reduceParty(mutable.value, e)
    }

    private fun control(playing: Boolean, pos: Double, kind: PartyNoticeKind) {
        val rev = (mutable.value.playback?.rev ?: 0) + 1
        apply(PartyEvent.State(PartyPlayback(playing, pos.coerceAtLeast(0.0), clock(), rev), "Démo"))
        apply(PartyEvent.Notice(PartyNotice(kind, "Démo", pos)))
    }

    override fun play(pos: Double) = control(true, pos, PartyNoticeKind.Play)
    override fun pause(pos: Double) = control(false, pos, PartyNoticeKind.Pause)
    override fun seek(pos: Double) = control(mutable.value.playback?.playing == true, pos, PartyNoticeKind.Seek)

    override fun sendChat(text: String) {
        val clean = cleanChat(text) ?: return
        apply(PartyEvent.Chat(PartyChatLine("d${seq++}", "Démo", clean, clock())))
    }

    override fun react(emoji: String) {
        if (emoji in PARTY_REACTIONS) apply(PartyEvent.React(PartyReaction("Démo", emoji, clock())))
    }

    override fun setReady(ready: Boolean, quality: String?) =
        apply(PartyEvent.Prep("Démo", ready, quality, if (ready) PrepStatus.Ready else PrepStatus.Searching))

    override fun start(countdownSec: Int) {
        val at = clock() + clampCountdown(countdownSec) * 1000L
        apply(PartyEvent.Countdown(at))
        apply(PartyEvent.State(PartyPlayback(true, mutable.value.playback?.pos ?: 0.0, at, (mutable.value.playback?.rev ?: 0) + 1), "Démo"))
    }

    override fun changeTitle(title: TitleSummary, season: Int?, episode: Int?) {
        val media = PartyMedia(title.type, title.id, title.imdbId, season, episode)
        val rev = (mutable.value.playback?.rev ?: 0) + 1
        apply(PartyEvent.Media(media, PartyPlayback(false, 0.0, clock(), rev), title = title.title, posterUrl = title.posterUrl))
    }

    override fun updateSettings(settings: PartySettings) {
        apply(PartyEvent.Settings(settings))
    }

    override fun leave() = apply(PartyEvent.Link(PartyLink.Closed))
}
