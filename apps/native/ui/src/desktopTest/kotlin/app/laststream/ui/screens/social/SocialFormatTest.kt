package app.laststream.ui.screens.social

import androidx.compose.ui.graphics.Color
import app.laststream.core.i18n.SocialStrings
import app.laststream.core.model.ActivityKind
import app.laststream.core.model.ChatMessage
import app.laststream.core.model.Evening
import app.laststream.core.model.EveningGuest
import app.laststream.core.model.EveningResponse
import app.laststream.core.model.Friend
import app.laststream.core.model.FriendWatch
import app.laststream.core.model.FriendWatching
import app.laststream.core.model.FriendsSnapshot
import app.laststream.core.model.Handle
import app.laststream.core.model.MediaType
import app.laststream.core.model.MessageKind
import app.laststream.core.model.MyStatus
import app.laststream.core.model.PartyMedia
import app.laststream.core.model.PartyRoom
import app.laststream.core.model.PartyVisibility
import app.laststream.core.model.PresenceStatus
import app.laststream.core.model.SocialProfile
import app.laststream.core.model.TitleSummary
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Formats et règles d'affichage du social (fonctions pures, heure et fuseau passés en argument). */
class SocialFormatTest {
    private val fr = SocialStrings.forCode("fr")
    private val en = SocialStrings.forCode("en")

    /** Mardi 15 décembre 2026, 12 h UTC. */
    private val noon = 1_797_336_000_000L
    private val hour = 3_600_000L
    private val day = 24 * hour
    private val dune = TitleSummary("438631", MediaType.Movie, "Dune")

    private fun friend(pid: String, status: PresenceStatus = PresenceStatus.Online, watching: FriendWatching? = null, name: String = pid) =
        Friend(pid, Handle(name, "AB23"), "#123456", status, watching = watching)

    private fun evening(startsAt: Long, host: Boolean = false, response: EveningResponse? = EveningResponse.Pending, guests: List<EveningGuest> = emptyList()) =
        Evening("e", "Dune", startsAt, "Europe/Paris", "h", "Camille", "#ff0000", host, response, guests)

    @Test
    fun couleurDAvatarFiltree() {
        assertEquals(Color(0xFF123456), hexColor("#123456"))
        assertEquals(Color(0xFF2F6F73), hexColor("red"))
        assertEquals(Color(0xFF2F6F73), hexColor(null))
    }

    @Test
    fun positionsEtEpisodes() {
        assertEquals("0:05", clockOf(5.4))
        assertEquals("34:12", clockOf(34 * 60 + 12.0))
        assertEquals("1:02:03", clockOf(3723.0))
        assertEquals("0:00", clockOf(-3.0))
        assertEquals("S01E03", episodeCode(1, 3))
        assertEquals("", episodeCode(1, null))
    }

    @Test
    fun presencesEtStatuts() {
        assertEquals(listOf("En ligne", "Absent", "Ne pas déranger", "Hors ligne"), PresenceStatus.entries.map { presenceLabel(it, fr) })
        assertEquals(listOf("En ligne", "Absent", "Ne pas déranger", "Invisible"), MyStatus.entries.map { myStatusLabel(it, fr) })
        assertEquals("Away", presenceLabel(PresenceStatus.Away, en))
    }

    @Test
    fun ligneDUnAmi() {
        val w = FriendWatching(TitleSummary("1", MediaType.Series, "Severance"), 2, 4, paused = true)
        assertEquals("Severance · S02E04 · en pause", friendLine(friend("a", watching = w), fr))
        assertEquals("Hors ligne", friendLine(friend("b", PresenceStatus.Offline, w), fr))
        assertEquals("🎬 Ciné", friendLine(friend("c").copy(statusEmoji = "🎬", statusText = "Ciné"), fr))
        assertEquals("En ligne", friendLine(friend("d"), fr))
    }

    @Test
    fun anciennete() {
        assertEquals("à l’instant", agoLabel(noon - 10_000, noon, fr))
        assertEquals("il y a 5 min", agoLabel(noon - 5 * 60_000, noon, fr))
        assertEquals("il y a 3 h", agoLabel(noon - 3 * hour, noon, fr))
        assertEquals("2 d ago", agoLabel(noon - 2 * day, noon, en))
        assertEquals("à l’instant", agoLabel(noon + hour, noon, fr))
    }

    @Test
    fun calendrierLocal() {
        assertEquals(1, weekdayOf(noon, 0)) // mardi
        assertEquals(3, weekdayOf(0, 0)) // jeudi 1er janvier 1970
        assertEquals(12 to 15, monthDayOf(localDay(noon, 0)))
        assertEquals(1 to 1, monthDayOf(0))
        assertEquals(2 to 29, monthDayOf(localDay(1_709_208_000_000L, 0))) // 29 février 2024
        val (start, end) = localDayBounds(noon, 60)
        assertEquals(noon - 13 * hour, start)
        assertEquals(start + day, end)
    }

    @Test
    fun jourEtHeureDUneSoiree() {
        val tonight = noon + 9 * hour
        assertEquals("Ce soir", dayLabel(tonight, noon, 0, fr))
        assertEquals("Demain", dayLabel(tonight + day, noon, 0, fr))
        assertEquals("sam. 19 déc.", dayLabel(noon + 4 * day, noon, 0, fr))
        assertEquals("Sat, Dec 19", dayLabel(noon + 4 * day, noon, 0, en))
        assertEquals("mar. 15 déc.", dayLabel(noon - 6 * hour, noon, 0, fr))
        assertEquals("21:00", timeLabel(tonight, 0, english = false))
        assertEquals("9:00 PM", timeLabel(tonight, 0, english = true))
        assertEquals("12:30 AM", timeLabel(noon + 12 * hour + 30 * 60_000, 0, english = true))
        assertEquals("22:00", timeLabel(tonight, 60, english = false))
    }

    @Test
    fun recurrenceEtResume() {
        assertEquals("", recurrenceLabel(null, noon, 0, fr))
        assertEquals("Chaque mardi", recurrenceLabel(1, noon, 0, fr))
        assertEquals("Un mardi sur deux", recurrenceLabel(2, noon, 0, fr))
        assertEquals("Every Tuesday", recurrenceLabel(1, noon, 0, en))
        val guests = listOf(EveningGuest("a", "A", "#111111", EveningResponse.Yes), EveningGuest("b", "B", "#111111", EveningResponse.No))
        assertEquals("Proposée par Camille · 1 sur 2 confirmés", eveningSummary(evening(noon, guests = guests), fr))
        assertEquals("Tu organises cette soirée", eveningSummary(evening(noon, host = true), fr))
    }

    @Test
    fun ouvrirOuRepondre() {
        val e = evening(noon + 10 * 60_000, host = true)
        assertTrue(canOpenRoom(e, noon))
        assertFalse(canOpenRoom(e, noon - hour))
        assertFalse(canOpenRoom(e.copy(partyId = "x"), noon))
        assertFalse(canOpenRoom(e.copy(isHost = false), noon))
        assertTrue(canAnswer(e.copy(isHost = false), noon))
        assertFalse(canAnswer(e.copy(isHost = false, cancelled = true), noon))
        assertFalse(canAnswer(e.copy(isHost = false), noon + hour))
    }

    @Test
    fun badgesEtErreurs() {
        assertEquals(listOf("Commencé", "Terminé", "Note", "Note", "Favori", "Liste"), ActivityKind.entries.map { activityBadge(it, fr) })
        assertEquals("Vous êtes déjà amis.", socialErrorText("already_friends", fr))
        assertEquals("Aucun profil avec ce pseudo exact.", socialErrorText("handle_not_found", fr))
        listOf("invalid_handle", "already_requested", "self", "friend_limit_reached").forEach { assertTrue(socialErrorText(it, fr) != fr.errGeneric) }
        assertEquals(fr.errGeneric, socialErrorText(null, fr))
    }

    @Test
    fun cartesDesSalonsEtSoirees() {
        val camille = friend("f1", watching = FriendWatching(dune), name = "Camille")
        val hugo = friend("f2", name = "Hugo", watching = FriendWatching(dune))
        val dnd = friend("f3", PresenceStatus.Dnd, FriendWatching(dune))
        val snap = FriendsSnapshot(friends = listOf(camille, hugo, dnd))
        val mine = PartyRoom("r1", "Dune", "Camille", PartyMedia(MediaType.Movie, "438631"), participants = 2)
        val public = PartyRoom("r2", "Alien", "Inconnu", PartyMedia(MediaType.Movie, "348"), PartyVisibility.Public, participants = 3)
        val full = public.copy(id = "r3", participants = 20)
        val items = sessionItems(snap, listOf(mine, public, full), listOf(evening(noon), evening(noon).copy(id = "c", cancelled = true)))
        assertEquals(listOf("room:r1", "watch:f2", "evening:e", "room:r2"), items.map { it.key })
        assertEquals(camille, (items[0] as SessionItem.Room).host)
        assertTrue((items[3] as SessionItem.Room).public)
    }

    @Test
    fun compteurDesAmis() {
        val list = listOf(friend("a", watching = FriendWatching(dune)), friend("b"), friend("c", PresenceStatus.Offline))
        assertEquals("2 en ligne · 1 regarde", friendsCountLine(list, fr))
        assertEquals("3 en ligne · 2 regardent", friendsCountLine(list.map { it.copy(status = PresenceStatus.Online, watching = FriendWatching(dune)) }.take(2) + friend("d"), fr))
        assertEquals("", friendsCountLine(listOf(friend("z", PresenceStatus.Offline)), fr))
        assertEquals(listOf("Maintenant", "Ce soir", "À venir", "Salons publics", "Passées"), EnsembleTab.entries.map { ensembleTabLabel(it, fr) })
    }

    @Test
    fun rechercheDAmis() {
        val list = listOf(friend("a", name = "Camille"), friend("b", name = "Hugo"))
        assertEquals(list, matchFriends(list, "  "))
        assertEquals(listOf(list[0]), matchFriends(list, "cam"))
        assertEquals(listOf(list[1]), matchFriends(list, "hugo#ab"))
        assertEquals(emptyList(), matchFriends(list, "zz"))
    }

    @Test
    fun apercuDesMessages() {
        val base = ChatMessage("m", "dm:f1", "f1", false, MessageKind.Text, "Salut", noon)
        assertEquals("Salut", messagePreview(base, fr))
        assertEquals("Watch party · Dune", messagePreview(base.copy(kind = MessageKind.Party, partyTitle = "Dune"), fr))
        assertEquals("Watch party", messagePreview(base.copy(kind = MessageKind.Party), fr))
        assertEquals("Titre partagé · Dune", messagePreview(base.copy(kind = MessageKind.Title, title = dune), fr))
        assertEquals("Salut", messagePreview(base.copy(kind = MessageKind.Moment), fr))
    }

    @Test
    fun ficheDUnAmi() {
        val p = SocialProfile("f1", Handle("Camille", "AB23"), "#123456", friendSince = noon - 3 * day, commonTitles = 4, hoursWatched = 0, notes = 2, friends = 7)
        assertEquals(listOf("Amis depuis sam. 12 déc.", "4 titres en commun", "2 notes", "7 amis"), profileStats(p, fr, 0, noon))
        val w = FriendWatch(friend("f1"), dune, noon, positionSec = 75.0)
        assertEquals("En cours · 1:15", historyLine(w, fr))
        assertEquals("En cours · S01E02 · 1:15", historyLine(w.copy(season = 1, episode = 2), fr))
        assertEquals("Terminé", historyLine(w.copy(finished = true), fr))
    }

    @Test
    fun formulaireDeSoiree() {
        assertEquals(noon - 12 * hour + 21 * hour + day, eveningStart(noon, 0, 1, 21 * 60))
        assertEquals(0, stepMinute(10, -15))
        assertEquals(24 * 60 - 15, stepMinute(24 * 60 - 15, 15))
        val w = EveningWhen()
        assertNull(w.draft("  ", noon, 0, "UTC"))
        assertEquals(EveningProblem.NoTitle, w.problem)
        w.minute = 6 * 60
        assertNull(w.draft("Dune", noon, 0, "UTC"))
        assertEquals(EveningProblem.Past, w.problem)
        w.minute = EVENING_DEFAULT_MIN
        w.repeat = 2
        repeat(EVENING_MAX_GUESTS + 2) { w.toggle("p$it") }
        assertEquals(EVENING_MAX_GUESTS, w.picked.size)
        w.toggle("p0")
        val d = w.draft("Dune", noon, 0, "UTC")!!
        assertEquals(noon + 9 * hour, d.startsAt)
        assertEquals(2, d.weeklyInterval)
        assertEquals(EVENING_MAX_GUESTS - 1, d.guests.size)
        assertNull(w.problem)
        assertEquals(fr.titlePlaceholder, problemText(EveningProblem.NoTitle, fr))
        assertEquals(fr.errGeneric, problemText(EveningProblem.Failed, fr))
    }
}
