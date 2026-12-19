package app.laststream.core.contract

import app.laststream.core.model.*
import app.laststream.core.repo.EveningsRepository
import app.laststream.core.repo.MessagesRepository
import app.laststream.core.repo.PartyRepository
import app.laststream.core.repo.PartySession
import app.laststream.core.repo.SocialRepository
import app.laststream.core.repo.TimelineNotesRepository
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

// Concept 3 — Contrats des ports sociaux et des watch parties : ce que promet chaque interface, sur la démo et sur l'API
// réelle (faux serveur, fausse WebSocket). Implémentations dans SocialImplementations.kt.

abstract class SocialRepositoryContract {
    /** Dépôt d'un profil ouvert, qui a au moins un ami [friendPid] et une demande reçue [requestPid]. */
    abstract suspend fun ready(): SocialRepository
    abstract val friendPid: String
    abstract val requestPid: String

    @Test
    fun relireDonneLeProfilEtLesAmis() = runTest {
        val s = ready()
        s.refresh()
        assertNotNull(s.me.value)
        assertTrue(s.friends.value.circle.any { it.pid == friendPid })
    }

    @Test
    fun unHandleInvalideEstRefuseSansAppel() = runTest {
        assertTrue(ready().addFriend("pas un handle").isFailure)
    }

    @Test
    fun accepterUneDemandeLaRetireDesDemandesRecues() = runTest {
        val s = ready()
        s.refresh()
        assertTrue(s.acceptRequest(requestPid).isSuccess)
        assertTrue(s.friends.value.incoming.none { it.pid == requestPid })
    }

    @Test
    fun retirerUnAmiLeRetireDeLaListe() = runTest {
        val s = ready()
        s.refresh()
        assertTrue(s.removeFriend(friendPid).isSuccess)
        assertTrue(s.friends.value.friends.none { it.pid == friendPid })
    }

    @Test
    fun leProfilDUnAmiPorteSonHandle() = runTest {
        val s = ready()
        s.refresh()
        val friend = s.friends.value.circle.first { it.pid == friendPid }
        assertEquals(friend.handle, s.profileOf(friendPid).handle)
    }

    @Test
    fun changerDeStatut() = runTest {
        val s = ready()
        s.refresh()
        assertTrue(s.setStatus(MyStatus.Dnd).isSuccess)
        assertEquals(MyStatus.Dnd, s.me.value?.status)
    }

    @Test
    fun poserPuisEffacerLeStatutPersonnalise() = runTest {
        val s = ready()
        s.refresh()
        assertTrue(s.setCustomStatus(CustomStatus("🍿", "Soirée SF")).isSuccess)
        assertEquals("🍿", s.me.value?.custom?.emoji)
        assertTrue(s.setCustomStatus(null).isSuccess)
        assertEquals(null, s.me.value?.custom)
    }

    @Test
    fun lesLecturesRepondent() = runTest {
        val s = ready()
        s.refresh()
        s.friendNotes(friendPid)
        s.friendHistory(friendPid)
        assertTrue(s.activity().isNotEmpty())
        assertTrue(s.homeWatching().isNotEmpty())
        assertTrue(s.homeRecommendations().all { it.word.isNotBlank() })
        assertTrue(s.setFavorite(friendPid, true).isSuccess)
        assertTrue(s.requestJoin(friendPid).isSuccess)
    }
}

abstract class MessagesRepositoryContract {
    /** Dépôt d'un profil ouvert, avec une conversation directe [conv]. */
    abstract suspend fun ready(): MessagesRepository
    abstract val conv: String

    @Test
    fun laConversationEstListee() = runTest {
        assertTrue(ready().conversations().any { it.id == conv })
    }

    @Test
    fun envoyerUnMessageLeRendMien() = runTest {
        val m = ready().sendMessage(conv, "  Coucou  ").getOrThrow()
        assertTrue(m.mine)
        assertEquals("Coucou", m.body)
    }

    @Test
    fun unMessageVideEstRefuse() = runTest {
        assertTrue(ready().sendMessage(conv, "   ").isFailure)
    }

    @Test
    fun lireLesMessagesEtMarquerLu() = runTest {
        val r = ready()
        assertTrue(r.messages(conv).isNotEmpty())
        assertTrue(r.markRead(conv).isSuccess)
    }
}

abstract class TimelineNotesRepositoryContract {
    /** Dépôt d'un profil ouvert. */
    abstract suspend fun ready(): TimelineNotesRepository
    private val target = NoteTarget(MediaType.Movie, "603")

    @Test
    fun lesNotesDuTitreSontTrieesParPosition() = runTest {
        val notes = ready().notes(target)
        assertTrue(notes.isNotEmpty())
        assertEquals(notes.sortedBy { it.positionSec }, notes)
    }

    @Test
    fun poserUneReactionPuisLaSupprimer() = runTest {
        val r = ready()
        val n = r.post(target, 30.0, true, " 🔥 ").getOrThrow()
        assertTrue(n.emoji)
        assertEquals("🔥", n.body)
        assertTrue(r.delete(n.id).isSuccess)
    }

    @Test
    fun carteDeChaleurDuTitre() = runTest {
        val b = ready().heatmap(target, 10)
        assertEquals(10, b.size)
        assertTrue(b.sum() > 0 && b.all { it >= 0 })
    }

    @Test
    fun corpsVideOuTropLongRefuse() = runTest {
        val r = ready()
        assertTrue(r.post(target, 1.0, false, "   ").isFailure)
        assertTrue(r.post(target, 1.0, false, "x".repeat(141)).isFailure)
        assertTrue(r.delete("inconnue").isFailure)
    }
}

abstract class EveningsRepositoryContract {
    /** Dépôt d'un profil ouvert dont l'hôte a une soirée à venir [eveningId]. */
    abstract suspend fun ready(): EveningsRepository
    abstract val eveningId: String

    @Test
    fun laSoireeAVenirEstListee() = runTest {
        assertTrue(ready().evenings(EveningScope.Upcoming).any { it.id == eveningId })
    }

    @Test
    fun creerUneSoiree() = runTest {
        val e = ready().createEvening(NewEvening("Ciné", 1_900_000_000_000, "Europe/Paris", listOf("f1"))).getOrThrow()
        assertTrue(e.isHost)
    }

    @Test
    fun repondreAnnulerEtOuvrir() = runTest {
        val r = ready()
        assertTrue(r.respondEvening(eveningId, EveningResponse.Yes).isSuccess)
        assertTrue(r.openEvening(eveningId).getOrThrow().isNotEmpty())
        assertTrue(r.cancelEvening(eveningId).isSuccess)
    }
}

abstract class PartyRepositoryContract {
    /** Dépôt d'un profil ouvert ; [roomId] existe et peut être rejoint ; [title] peut être lu en salon. */
    abstract suspend fun ready(): PartyRepository
    abstract val roomId: String
    abstract val title: TitleSummary

    @Test
    fun annuaireEtDetail() = runTest {
        val r = ready()
        assertTrue(r.publicRooms().isNotEmpty())
        assertEquals(roomId, r.room(roomId).id)
    }

    @Test
    fun creerUnSalon() = runTest {
        val room = ready().createRoom(NewParty(title)).getOrThrow()
        assertTrue(room.id.isNotEmpty())
        assertEquals(title.type, room.media.type)
    }

    @Test
    fun leLienDInvitationMeneAuSalon() = runTest {
        val r = ready()
        val link = r.createInviteLink(roomId).getOrThrow()
        assertTrue(link.startsWith(r.shareBase))
        assertEquals(roomId, roomIdOfCode(link))
    }

    @Test
    fun inviterEtTerminer() = runTest {
        val r = ready()
        assertTrue(r.inviteFriend(roomId, "f1").isSuccess)
        assertTrue(r.endRoom(roomId).isSuccess)
    }

    @Test
    fun unSalonInconnuNeSOuvrePas() = runTest {
        assertTrue(ready().openSession("inconnuinconnu00").isFailure)
    }
}

abstract class PartySessionContract {
    /** Séance ouverte sur un salon dont le profil local est l'hôte, `welcome` déjà reçu. */
    abstract suspend fun ready(): PartySession

    private suspend fun PartySession.until(p: (PartyState) -> Boolean): PartyState =
        withContext(Dispatchers.Default) { withTimeout(5_000) { state.first(p) } }

    @Test
    fun leWelcomeOuvreLaSeance() = runTest {
        val s = ready().until { it.link == PartyLink.Open }
        assertTrue(s.amHost)
        assertNotNull(s.room)
    }

    @Test
    fun quitterFermeLaSeance() = runTest {
        val s = ready()
        s.until { it.link == PartyLink.Open }
        s.leave()
        assertEquals(PartyLink.Closed, s.until { it.link == PartyLink.Closed }.link)
    }

    @Test
    fun lHorlogeServeurEstDisponible() = runTest {
        assertTrue(ready().serverNow() > 0)
    }
}
