package app.laststream.core.demo

import app.laststream.core.model.*
import app.laststream.core.repo.EveningsRepository
import app.laststream.core.repo.MessagesRepository
import app.laststream.core.repo.NotesRepository
import app.laststream.core.repo.SocialRepository
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/** Heure murale de la démonstration (les soirées « ce soir » et l'horloge des salons simulés en dépendent). */
@OptIn(kotlin.time.ExperimentalTime::class)
fun demoNow(): Long = kotlin.time.Clock.System.now().toEpochMilliseconds()

private const val HOUR = 3_600_000L
private const val MINUTE = 60_000L

/** Amis, messages et soirées de démonstration (aucun réseau) : de quoi parcourir tout le social hors ligne. */
class DemoSocialRepository(private val titles: List<TitleSummary>, private val clock: () -> Long) : SocialRepository {
    private fun t(i: Int) = titles[i % titles.size]
    private val start = clock()

    private val people = listOf(
        Friend("f1", Handle("Camille", "7KQ2"), "#7C5CFF", PresenceStatus.Online, avatar = "🦊", watching = FriendWatching(t(1), positionSec = 1260.0, durationSec = 888.0), favorite = true),
        Friend("f2", Handle("Hugo", "M4XP"), "#19C3A6", PresenceStatus.Online, avatar = "🎬", statusEmoji = "🍿", statusText = "Soirée film"),
        Friend("f3", Handle("Inès", "R9TB"), "#FFB020", PresenceStatus.Away),
        Friend("f4", Handle("Yann", "2HJD"), "#E5484D", PresenceStatus.Dnd),
        Friend("f5", Handle("Léa", "W8NC"), "#4ADE80", PresenceStatus.Offline, lastSeen = start - 3 * HOUR),
    )
    private val snapshot = MutableStateFlow(
        FriendsSnapshot(
            friends = people,
            household = listOf(Friend("p2", Handle("Enfants", "K3ZA"), "#FFB020", PresenceStatus.Online, household = true)),
            incoming = listOf(FriendRequest("r1", Handle("Maëlle", "5TQV"), "#FF5A36", start - HOUR, incoming = true)),
            outgoing = listOf(FriendRequest("r2", Handle("Paul", "9GXE"), "#5B3A7A", start - 2 * HOUR, incoming = false)),
        ),
    )
    private val current = MutableStateFlow<SocialMe?>(null)
    override val friends: StateFlow<FriendsSnapshot> = snapshot
    override val me: StateFlow<SocialMe?> = current
    override val messages = DemoMessagesRepository(people, titles, clock)
    override val evenings = DemoEveningsRepository(people, titles, clock)
    override val notes = DemoNotesRepository(clock)

    override suspend fun refresh() {
        if (current.value == null) current.value = SocialMe("p1", Handle("Démo", "D3M0"), MyStatus.Online, "#7C5CFF")
    }

    override suspend fun setStatus(status: MyStatus): Result<Unit> {
        refresh()
        current.value = current.value?.copy(status = status)
        return Result.success(Unit)
    }

    override suspend fun setCustomStatus(status: CustomStatus?): Result<Unit> {
        refresh()
        current.value = current.value?.copy(custom = status)
        return Result.success(Unit)
    }

    override suspend fun addFriend(handle: String): Result<Boolean> {
        val h = validateHandle(handle) ?: return Result.failure(IllegalArgumentException("invalid_handle"))
        val s = snapshot.value
        if (s.friends.any { it.handle == h }) return Result.failure(IllegalStateException("already_friends"))
        snapshot.value = s.copy(outgoing = s.outgoing + FriendRequest("r-${h.full}", h, "#3b3750", clock(), incoming = false))
        return Result.success(false)
    }

    override suspend fun acceptRequest(pid: String): Result<Unit> {
        val s = snapshot.value
        val r = s.incoming.firstOrNull { it.pid == pid } ?: return Result.failure(NoSuchElementException("request_not_found"))
        snapshot.value = s.copy(incoming = s.incoming - r, friends = s.friends + Friend(r.pid, r.handle, r.avatarColor, PresenceStatus.Online, avatar = r.avatar))
        return Result.success(Unit)
    }

    override suspend fun declineRequest(pid: String): Result<Unit> {
        val s = snapshot.value
        snapshot.value = s.copy(incoming = s.incoming.filter { it.pid != pid }, outgoing = s.outgoing.filter { it.pid != pid })
        return Result.success(Unit)
    }

    override suspend fun removeFriend(pid: String): Result<Unit> {
        snapshot.value = snapshot.value.copy(friends = snapshot.value.friends.filter { it.pid != pid })
        return Result.success(Unit)
    }

    override suspend fun setFavorite(pid: String, favorite: Boolean): Result<Unit> {
        snapshot.value = snapshot.value.copy(friends = snapshot.value.friends.map { if (it.pid == pid) it.copy(favorite = favorite) else it })
        return Result.success(Unit)
    }

    override suspend fun profileOf(pid: String): SocialProfile {
        val f = snapshot.value.circle.firstOrNull { it.pid == pid }
        val handle = f?.handle ?: current.value?.handle ?: Handle("Démo", "D3M0")
        return SocialProfile(
            pid, handle, f?.avatarColor ?: "#7C5CFF", avatar = f?.avatar, bio = "Fan de films d’animation et de science-fiction.",
            statusEmoji = f?.statusEmoji, statusText = f?.statusText, favorites = titles.take(4), hoursWatched = 128, notes = 14,
            friends = 23, friendSince = start - 90 * 24 * HOUR, commonTitles = 7, mutualFriends = 3,
        )
    }

    override suspend fun friendNotes(pid: String): List<FriendNote> = listOf(
        FriendNote("n1", "Camille", "#7C5CFF", 312.0, false, "La scène du papillon, culte.", start - 2 * HOUR, t(0), authorPid = pid),
        FriendNote("n2", "Camille", "#7C5CFF", 95.0, true, "😂", start - 26 * HOUR, t(1), authorPid = pid),
        FriendNote("n3", "Camille", "#7C5CFF", 620.0, false, "Le retournement final est incroyable !", start - 48 * HOUR, t(2), hidden = true, authorPid = pid),
    )

    override suspend fun friendLibrary(pid: String): List<TitleSummary> = titles.take(5)

    override suspend fun friendHistory(pid: String): List<FriendWatch> {
        val f = snapshot.value.circle.firstOrNull { it.pid == pid } ?: people.first()
        return titles.take(3).mapIndexed { i, title -> FriendWatch(f, title, start - (i + 1) * 5 * HOUR, positionSec = 300.0 * (i + 1), durationSec = 900.0, finished = i == 2) }
    }

    override suspend fun activity(): List<ActivityEntry> = listOf(
        ActivityEntry("a1", "f1", "Camille", "#7C5CFF", ActivityKind.Started, t(1), start - 20 * MINUTE, avatar = people[0].avatar),
        ActivityEntry("a2", "f2", "Hugo", "#19C3A6", ActivityKind.Rated, t(2), start - 3 * HOUR, rating = 4.5, avatar = people[1].avatar),
        ActivityEntry("a3", "f3", "Inès", "#FFB020", ActivityKind.Finished, t(3), start - 5 * HOUR),
        ActivityEntry("a4", "f4", "Yann", "#E5484D", ActivityKind.Favorited, t(4), start - 9 * HOUR),
        ActivityEntry("a5", "f2", "Hugo", "#19C3A6", ActivityKind.Noted, t(0), start - 30 * HOUR, avatar = people[1].avatar),
    )

    override suspend fun homeWatching(): List<FriendWatch> = listOf(
        FriendWatch(people[0], t(1), start - 5 * MINUTE, positionSec = 1260.0, durationSec = 888.0, live = true),
        FriendWatch(people[2], t(5), start - 4 * HOUR, season = 1, episode = 2, positionSec = 240.0, durationSec = 600.0),
        FriendWatch(people[1], t(3), start - 26 * HOUR, positionSec = 600.0, durationSec = 654.0, finished = true),
    )
}

/** Conversations de démonstration : un message envoyé apparaît tout de suite, lu. */
class DemoMessagesRepository(people: List<Friend>, titles: List<TitleSummary>, private val clock: () -> Long) : MessagesRepository {
    private val start = clock()
    private val threads = mutableMapOf(
        dmConv("f1") to mutableListOf(
            ChatMessage("m1", dmConv("f1"), "f1", false, MessageKind.Text, "On se fait Sintel ce soir ?", start - 50 * MINUTE),
            ChatMessage("m2", dmConv("f1"), "p1", true, MessageKind.Text, "Carrément, 21 h ?", start - 45 * MINUTE),
            ChatMessage("m3", dmConv("f1"), "f1", false, MessageKind.Title, "", start - 40 * MINUTE, title = titles[1 % titles.size]),
        ),
        dmConv("f2") to mutableListOf(
            ChatMessage("m4", dmConv("f2"), "f2", false, MessageKind.Party, "", start - 3 * HOUR, partyId = "demoRoomPublic01xx", partyTitle = "Tears of Steel"),
        ),
    )
    private val names = people.associate { it.pid to Triple(it.displayName, it.avatarColor, it.avatar) }
    private val unread = mutableMapOf(dmConv("f1") to 1, dmConv("f2") to 1)

    override suspend fun conversations(): List<Conversation> = threads.map { (conv, list) ->
        val peer = peerOfConv(conv)
        val (name, color, avatar) = names[peer] ?: Triple("?", "#3b3750", null)
        Conversation(conv, name, color, unread[conv] ?: 0, peerPid = peer, last = list.lastOrNull(), avatar = avatar)
    }.sortedByDescending { it.last?.createdAt ?: 0 }

    override suspend fun messages(conv: String): List<ChatMessage> = threads[conv].orEmpty().toList()

    override suspend fun sendMessage(conv: String, text: String): Result<ChatMessage> {
        val body = cleanMessage(text) ?: return Result.failure(IllegalArgumentException("empty_message"))
        val list = threads.getOrPut(conv) { mutableListOf() }
        val m = ChatMessage("m${start}-${list.size}", conv, "p1", true, MessageKind.Text, body, clock())
        list += m
        return Result.success(m)
    }

    override suspend fun markRead(conv: String): Result<Unit> {
        unread[conv] = 0
        return Result.success(Unit)
    }
}

/** Soirées de démonstration : une ce soir, une la semaine prochaine, une passée. */
class DemoEveningsRepository(people: List<Friend>, titles: List<TitleSummary>, private val clock: () -> Long) : EveningsRepository {
    private val start = clock()
    private val guests = people.take(3).map { EveningGuest(it.pid, it.displayName, it.avatarColor, EveningResponse.Yes, avatar = it.avatar) }
    private val list = mutableListOf(
        Evening("e1", titles[1 % titles.size].title, start + 2 * HOUR, "Europe/Paris", "p1", "Démo", "#7C5CFF", isHost = true, guests = guests),
        Evening("e2", "Soirée Blender", start + 6 * 24 * HOUR, "Europe/Paris", "f2", "Hugo", "#19C3A6", isHost = false, myResponse = EveningResponse.Pending, guests = guests, weeklyInterval = 1, hostAvatar = people[1].avatar),
        Evening("e3", titles[0].title, start - 3 * 24 * HOUR, "Europe/Paris", "f1", "Camille", "#7C5CFF", isHost = false, myResponse = EveningResponse.Yes, guests = guests, hostAvatar = people[0].avatar),
    )

    override suspend fun evenings(scope: EveningScope): List<Evening> = when (scope) {
        EveningScope.Upcoming -> list.filter { it.startsAt >= clock() - TONIGHT_GRACE_MS }
        EveningScope.Past -> list.filter { it.startsAt < clock() - TONIGHT_GRACE_MS }
        EveningScope.Invites -> list.filter { it.startsAt >= clock() && !it.isHost && it.myResponse == EveningResponse.Pending }
    }

    override suspend fun createEvening(evening: NewEvening): Result<Evening> {
        val e = Evening("e${list.size + 1}", evening.title, evening.startsAt, evening.tz, "p1", "Démo", "#7C5CFF", isHost = true, weeklyInterval = evening.weeklyInterval)
        list += e
        return Result.success(e)
    }

    override suspend fun respondEvening(id: String, response: EveningResponse): Result<Unit> = update(id) { it.copy(myResponse = response) }

    override suspend fun cancelEvening(id: String): Result<Unit> = update(id) { it.copy(cancelled = true) }

    override suspend fun openEvening(id: String): Result<String> {
        val room = DEMO_ROOM_ID
        return update(id) { it.copy(partyId = room) }.map { room }
    }

    private fun update(id: String, f: (Evening) -> Evening): Result<Unit> {
        val i = list.indexOfFirst { it.id == id }
        if (i < 0) return Result.failure(NoSuchElementException("evening_not_found"))
        list[i] = f(list[i])
        return Result.success(Unit)
    }
}

/** Notes horodatées de démonstration (lecture, ajout, édition, suppression en mémoire). */
class DemoNotesRepository(private val clock: () -> Long) : NotesRepository {
    private val byKey = mutableMapOf<String, MutableList<FriendNote>>()
    private var seq = 10

    private fun key(req: PlayRequest): String = "${req.title.type.name}:${req.title.id}:${req.season ?: 0}:${req.episode ?: 0}"

    private fun seed(req: PlayRequest): MutableList<FriendNote> = byKey.getOrPut(key(req)) {
        val now = clock()
        mutableListOf(
            FriendNote("dn1", "Camille", "#7C5CFF", 95.0, true, "🔥", now - 2 * HOUR, req.title, req.season, req.episode, authorPid = "f1"),
            FriendNote("dn2", "Hugo", "#19C3A6", 210.0, false, "Ce plan est incroyable !", now - HOUR, req.title, req.season, req.episode, authorPid = "f2"),
            FriendNote("dn3", "Démo", "#FF5A36", 340.0, true, "😂", now - 20 * MINUTE, req.title, req.season, req.episode, authorPid = "p1"),
        )
    }

    override suspend fun mediaNotes(request: PlayRequest): List<FriendNote> = seed(request).sortedBy { it.positionSec }

    override suspend fun postNote(request: PlayRequest, positionSec: Double, emoji: Boolean, body: String): Result<FriendNote> {
        val note = FriendNote(
            id = "dn${++seq}", authorName = "Démo", authorColor = "#FF5A36", positionSec = positionSec.coerceAtLeast(0.0),
            emoji = emoji, body = body, createdAt = clock(), title = request.title, season = request.season, episode = request.episode, authorPid = "p1",
        )
        seed(request).add(note)
        return Result.success(note)
    }

    override suspend fun updateNote(id: String, emoji: Boolean, body: String): Result<FriendNote> {
        for (list in byKey.values) {
            val i = list.indexOfFirst { it.id == id }
            if (i >= 0) {
                val updated = list[i].copy(emoji = emoji, body = body)
                list[i] = updated
                return Result.success(updated)
            }
        }
        return Result.failure(NoSuchElementException("note_not_found"))
    }

    override suspend fun deleteNote(id: String): Result<Unit> {
        for (list in byKey.values) {
            if (list.removeAll { it.id == id }) return Result.success(Unit)
        }
        return Result.failure(NoSuchElementException("note_not_found"))
    }
}
