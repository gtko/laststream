package app.laststream.core.repo

import app.laststream.core.model.*
import kotlinx.coroutines.flow.StateFlow

// Ports du social et des watch parties, consommés par ui.screens.social. Implémentations : réelle (core.data, API
// /user/social et /party de services/core, WebSocket des salons) et démonstration (core.demo).

/**
 * Amis, présence, profils, messages, notes, activité et soirées du profil actif (`/user/social/…`). Les lectures lèvent
 * une `ApiException` en cas d'échec ; les commandes rendent un `Result` (code d'erreur du serveur dans l'exception).
 */
interface SocialRepository {
    /** Amis, foyer et demandes, relus par [refresh] (et en direct quand le canal temps réel est ouvert). */
    val friends: StateFlow<FriendsSnapshot>
    /** Profil social agissant, null tant qu'il n'est pas chargé. */
    val me: StateFlow<SocialMe?>

    suspend fun refresh()
    suspend fun setStatus(status: MyStatus): Result<Unit>
    /** Pose le statut personnalisé (`PUT /profile`, champ `customStatus`), ou l'efface avec null. */
    suspend fun setCustomStatus(status: CustomStatus?): Result<Unit>
    /** Demande d'ami à `Nom#TAG` (validé avant tout appel : `invalid_handle`). Rend true si c'est déjà un ami (demande croisée). */
    suspend fun addFriend(handle: String): Result<Boolean>
    suspend fun acceptRequest(pid: String): Result<Unit>
    /** Refuse une demande reçue ou annule une demande envoyée. */
    suspend fun declineRequest(pid: String): Result<Unit>
    suspend fun removeFriend(pid: String): Result<Unit>
    suspend fun setFavorite(pid: String, favorite: Boolean): Result<Unit>

    suspend fun profileOf(pid: String): SocialProfile
    suspend fun friendNotes(pid: String): List<FriendNote>
    suspend fun friendHistory(pid: String): List<FriendWatch>
    /** Bibliothèque partagée d'un ami (`GET /friends/:pid/library`), vide par défaut. */
    suspend fun friendLibrary(pid: String): List<TitleSummary> = emptyList()
    suspend fun activity(): List<ActivityEntry>
    /** Dernière progression de chaque ami (rangée de l'accueil). */
    suspend fun homeWatching(): List<FriendWatch>

    /** Conversations et messages. */
    val messages: MessagesRepository
    /** Soirées planifiées. */
    val evenings: EveningsRepository
    /** Notes et réactions horodatées sur la barre de lecture (`/user/social/notes`). */
    val notes: NotesRepository get() = EmptyNotesRepository
}

/** Notes horodatées d'un film ou d'un épisode (`/user/social/notes`). */
interface NotesRepository {
    suspend fun mediaNotes(request: PlayRequest): List<FriendNote>
    suspend fun postNote(request: PlayRequest, positionSec: Double, emoji: Boolean, body: String): Result<FriendNote>
    suspend fun updateNote(id: String, emoji: Boolean, body: String): Result<FriendNote>
    suspend fun deleteNote(id: String): Result<Unit>
}

private object EmptyNotesRepository : NotesRepository {
    override suspend fun mediaNotes(request: PlayRequest): List<FriendNote> = emptyList()
    override suspend fun postNote(request: PlayRequest, positionSec: Double, emoji: Boolean, body: String): Result<FriendNote> =
        Result.failure(UnsupportedOperationException("notes"))
    override suspend fun updateNote(id: String, emoji: Boolean, body: String): Result<FriendNote> =
        Result.failure(UnsupportedOperationException("notes"))
    override suspend fun deleteNote(id: String): Result<Unit> = Result.failure(UnsupportedOperationException("notes"))
}

/** Conversations directes (`dm:<pid>`) et de groupe (`g:<id>`) du profil actif (`/user/social/conv…`). */
interface MessagesRepository {
    suspend fun conversations(): List<Conversation>
    suspend fun messages(conv: String): List<ChatMessage>
    suspend fun sendMessage(conv: String, text: String): Result<ChatMessage>
    suspend fun markRead(conv: String): Result<Unit>
}

/** Soirées planifiées (`/user/social/evenings*`). */
interface EveningsRepository {
    suspend fun evenings(scope: EveningScope): List<Evening>
    suspend fun createEvening(evening: NewEvening): Result<Evening>
    suspend fun respondEvening(id: String, response: EveningResponse): Result<Unit>
    suspend fun cancelEvening(id: String): Result<Unit>
    /** L'hôte ouvre le salon de la soirée (de T-15 min à T+2 h) : rend l'identifiant du salon. */
    suspend fun openEvening(id: String): Result<String>
}

/** Salons de visionnage (`/party`) : annuaire, création, invitations, et connexion temps réel ([PartySession]). */
interface PartyRepository {
    /** Adresse publique des liens d'invitation (QR code). */
    val shareBase: String

    suspend fun publicRooms(): List<PartyRoom>
    suspend fun room(id: String): PartyRoom
    suspend fun createRoom(party: NewParty): Result<PartyRoom>
    /** Lien d'invitation sans compte de l'hôte (`/#/party/join/<id>?t=<jeton>`), le même à chaque appel. */
    suspend fun createInviteLink(roomId: String): Result<String>
    suspend fun inviteFriend(roomId: String, pid: String): Result<Unit>
    suspend fun endRoom(roomId: String): Result<Unit>
    /** Rejoint le salon (ticket puis WebSocket) ; un refus définitif (salon fini, plein, exclu) échoue ici. */
    suspend fun openSession(roomId: String): Result<PartySession>
}

/**
 * Séance dans un salon : connexion WebSocket, horloge serveur (ping/pong), reconnexion avec reprise, commandes du protocole
 * (`ClientMessage`). Les commandes ne bloquent pas : elles partent si la connexion est ouverte, sinon sont ignorées.
 */
interface PartySession {
    val roomId: String
    val state: StateFlow<PartyState>

    /** Instant serveur estimé (ms), pour la position attendue (`expectedPosition`). */
    fun serverNow(): Long

    fun play(pos: Double)
    fun pause(pos: Double)
    fun seek(pos: Double)
    fun sendChat(text: String)
    fun react(emoji: String)
    fun setReady(ready: Boolean, quality: String? = null)
    /** Départ (hôte) : la lecture reprend après [countdownSec] secondes. */
    fun start(countdownSec: Int)
    /** Changement de titre en direct depuis le salon d'attente (hôte). */
    fun changeTitle(title: TitleSummary, season: Int? = null, episode: Int? = null) {}
    /** Mise à jour des réglages du salon (hôte). */
    fun updateSettings(settings: PartySettings) {}
    /** Quitte le salon (fermeture normale, pas de reconnexion). */
    fun leave()
}
