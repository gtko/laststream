package app.laststream.core.data

import app.laststream.core.api.*
import app.laststream.core.data.SocialHttp.Companion.seg
import app.laststream.core.model.*
import app.laststream.core.repo.PartyRepository
import app.laststream.core.repo.PartySession
import io.ktor.http.HttpMethod
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob

/**
 * Salons de visionnage (`/party`, socialApi.ts du web) : annuaire public, création, lien d'invitation de l'hôte, invitation
 * d'un ami, fin du salon, et séance temps réel ([RealPartySession]) avec un ticket de `POST /party/:id/join`.
 */
class RealPartyRepository(
    private val http: SocialHttp,
    private val connector: SocketConnector,
    private val clock: () -> Long,
    private val sessionScope: () -> CoroutineScope = { CoroutineScope(SupervisorJob() + Dispatchers.Default) },
) : PartyRepository {
    private val api get() = http.api
    override val shareBase: String get() = api.base

    private fun profile(): String = http.pid()

    override suspend fun publicRooms(): List<PartyRoom> {
        val pid = profile()
        return api.party("?profileId=${seg(pid)}&limit=$LIST_LIMIT", PartyListDto.serializer(), profileId = pid).rooms.map { it.toRoom() }
    }

    override suspend fun room(id: String): PartyRoom = api.party("/${seg(id)}", RoomEnvelopeDto.serializer()).room.toRoom()

    override suspend fun createRoom(party: NewParty): Result<PartyRoom> = runCatching {
        val pid = profile()
        api.party("", RoomEnvelopeDto.serializer(), HttpMethod.Post, api.encode(CreatePartyDto.serializer(), party.toDto(pid)), profileId = pid).room.toRoom()
    }.rethrowCancellation()

    override suspend fun createInviteLink(roomId: String): Result<String> = runCatching {
        val pid = profile()
        val body = api.encode(InviteLinkWriteDto.serializer(), InviteLinkWriteDto(pid))
        val invite = api.party("/${seg(roomId)}/invite-link", PartyInviteDto.serializer(), HttpMethod.Post, body, profileId = pid)
        guestLinkOf(shareBase, roomId, invite.token)
    }.rethrowCancellation()

    override suspend fun inviteFriend(roomId: String, pid: String): Result<Unit> = runCatching {
        val me = profile()
        api.partyUnit("/${seg(roomId)}/invite", HttpMethod.Post, api.encode(PidDto.serializer(), PidDto(pid)), profileId = me, headers = mapOf(SocialHttp.PROFILE_HEADER to me))
    }.rethrowCancellation()

    override suspend fun endRoom(roomId: String): Result<Unit> = runCatching {
        api.partyUnit("/${seg(roomId)}", HttpMethod.Delete)
    }.rethrowCancellation()

    private suspend fun ticket(roomId: String): String {
        val pid = profile()
        val t = api.party("/${seg(roomId)}/join", JoinTicketDto.serializer(), HttpMethod.Post, api.encode(ProfileIdDto.serializer(), ProfileIdDto(pid)), profileId = pid)
        return socketUrl(api.base, t.wsPath)
    }

    override suspend fun openSession(roomId: String): Result<PartySession> = runCatching {
        // Premier ticket demandé ici : un refus définitif (salon fini, plein, exclu) échoue avant toute connexion.
        var first: String? = ticket(roomId)
        val session = RealPartySession(
            roomId,
            ticketUrl = { first?.also { first = null } ?: ticket(roomId) },
            connector = connector,
            scope = sessionScope(),
            clock = clock,
        )
        session.start()
        session as PartySession
    }.rethrowCancellation()

    companion object {
        const val LIST_LIMIT = 20
    }
}
