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
    /** Demande à un ami qui regarde seul de l'accueillir dans une watch party (refusée si son `watchWith` vaut `never`). */
    suspend fun requestJoin(pid: String): Result<Unit>

    suspend fun profileOf(pid: String): SocialProfile
    suspend fun friendNotes(pid: String): List<FriendNote>
    suspend fun friendHistory(pid: String): List<FriendWatch>
    suspend fun activity(): List<ActivityEntry>
    /** Dernière progression de chaque ami (rangée de l'accueil). */
    suspend fun homeWatching(): List<FriendWatch>
    /** Coups de cœur récents des amis (rangée « Coups de cœur de tes amis » de l'accueil). */
    suspend fun homeRecommendations(): List<FriendReco>

    /** Conversations et messages. */
    val messages: MessagesRepository
    /** Soirées planifiées. */
    val evenings: EveningsRepository
    /** Réactions et notes horodatées du lecteur. */
    val notes: TimelineNotesRepository
}

/**
 * Réactions et notes horodatées posées pendant la lecture (`/user/social/notes`, sessionSocial.ts du web) : visibles des
 * amis et du foyer à la même position du titre. Texte de 1 à 140 caractères, ou un emoji.
 */
interface TimelineNotesRepository {
    /** Notes visibles du titre, triées par position. */
    suspend fun notes(target: NoteTarget): List<FriendNote>
    /** Pose une note à [positionSec] ; un corps vide ou trop long est refusé (`invalid_body`). */
    suspend fun post(target: NoteTarget, positionSec: Double, emoji: Boolean, body: String): Result<FriendNote>
    /** Supprime une de ses notes. */
    suspend fun delete(id: String): Result<Unit>
    /** Carte de chaleur des notes du titre (`/user/social/notes/heatmap`) : un compte par tranche, [buckets] tranches. */
    suspend fun heatmap(target: NoteTarget, buckets: Int = HeatRules.BUCKETS): List<Int>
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
    /** Quitte le salon (fermeture normale, pas de reconnexion). */
    fun leave()
}
