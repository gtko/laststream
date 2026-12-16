package app.laststream.core.data

import app.laststream.core.api.ApiClient
import app.laststream.core.api.ApiException
import app.laststream.core.api.HouseholdCreateDto
import app.laststream.core.api.HouseholdCreatedDto
import app.laststream.core.api.HouseholdInvitesDto
import app.laststream.core.api.ReferralInviteDto
import app.laststream.core.api.ReferralInviteWrapDto
import app.laststream.core.api.ReferralInvitesDto
import app.laststream.core.api.ReferralMessageDto
import app.laststream.core.api.ReferralSentDto
import app.laststream.core.api.SyncDeviceDto
import app.laststream.core.api.SyncPendingDto
import app.laststream.core.api.SyncPollDto
import app.laststream.core.api.SyncRunDto
import app.laststream.core.api.SyncStatesDto
import app.laststream.core.api.parseIsoMillis
import app.laststream.core.model.HouseholdInvite
import app.laststream.core.model.HouseholdLink
import app.laststream.core.model.ReferralTicket
import app.laststream.core.model.SyncDeviceCode
import app.laststream.core.model.SyncService
import app.laststream.core.model.SyncState
import app.laststream.core.repo.AuthState
import app.laststream.core.repo.ConnectionsRepository
import io.ktor.http.HttpMethod
import io.ktor.http.encodeURLParameter
import io.ktor.http.encodeURLPathPart
import kotlinx.coroutines.delay
import kotlinx.serialization.json.JsonObject

/**
 * Trakt / Simkl (`/user/profiles/:id/sync…`, data/syncApi.ts du web) et invitations au foyer (`/user/household-invites`,
 * data/householdApi.ts). Le serveur garde les jetons des services ; l'app ne voit que l'état du lien et le code à saisir.
 */
class RealConnectionsRepository(
    private val api: ApiClient,
    private val auth: RealAuthRepository,
    private val clock: () -> Long,
) : ConnectionsRepository {

    override suspend fun syncStates(profileId: String): List<SyncState> {
        val d = api.user(base(profileId), SyncStatesDto.serializer(), profileId = profileId)
        return SyncService.entries.map { svc ->
            val s = d.services[key(svc)]
            val link = s?.link
            SyncState(svc, s?.available == true, link != null, link?.username, link?.lastSyncAt, link?.lastError)
        }
    }

    override suspend fun startSync(profileId: String, service: SyncService): Result<SyncDeviceCode> = runCatching {
        val d = api.user(base(profileId) + "/" + key(service) + "/device", SyncDeviceDto.serializer(), HttpMethod.Post, JsonObject(emptyMap()), profileId = profileId)
        val left = parseIsoMillis(d.expiresAt)?.let { ((it - clock()) / 1000).toInt() }?.coerceAtLeast(0) ?: 600
        SyncDeviceCode(service, d.userCode, d.verificationUrl, d.verificationUrlComplete ?: d.verificationUrl, left, d.interval.coerceIn(1, 30), d.pending)
    }.rethrowCancellation()

    override suspend fun awaitSync(profileId: String, code: SyncDeviceCode): Result<Boolean> = runCatching {
        val deadline = clock() + code.expiresInSec * 1000L
        var wait = code.intervalSec * 1000L
        while (clock() < deadline) {
            delay(wait)
            val status = poll(profileId, code)
            when (status) {
                "connected" -> return@runCatching true
                "expired", "denied", "invalid" -> return@runCatching false
                "slow_down" -> wait += 5000
            }
        }
        false
    }.rethrowCancellation()

    override suspend fun runSync(profileId: String, service: SyncService): Result<Unit> = runCatching {
        api.userUnit(base(profileId) + "/" + key(service) + "/run", HttpMethod.Post, api.encode(SyncRunDto.serializer(), SyncRunDto()), profileId = profileId)
    }.rethrowCancellation()

    override suspend fun unlinkSync(profileId: String, service: SyncService): Result<Unit> = runCatching {
        api.userUnit(base(profileId) + "/" + key(service), HttpMethod.Delete, profileId = profileId)
    }.rethrowCancellation()

    override suspend fun householdInvites(): List<HouseholdInvite> =
        api.user("/household-invites", HouseholdInvitesDto.serializer()).invites.map {
            HouseholdInvite(it.id, it.profileId, it.profileName, it.expiresAt, it.state)
        }

    override suspend fun createHouseholdInvite(profileId: String): Result<HouseholdLink> = runCatching {
        val actor = (auth.state.value as? AuthState.SignedIn)?.profile?.id ?: profileId
        val d = api.user(
            "/profiles/${profileId.encodeURLPathPart()}/household-invite", HouseholdCreatedDto.serializer(), HttpMethod.Post,
            api.encode(HouseholdCreateDto.serializer(), HouseholdCreateDto()), profileId = actor, headers = mapOf("x-profile-id" to actor),
        )
        HouseholdLink(d.id, foyerLink(api.base, d.token), d.expiresAt)
    }.rethrowCancellation()

    override suspend fun revokeHouseholdInvite(inviteId: String): Result<Unit> = runCatching {
        api.userUnit("/household-invites/${inviteId.encodeURLPathPart()}", HttpMethod.Delete)
    }.rethrowCancellation()

    override suspend fun referrals(): List<ReferralTicket> =
        api.user("/invites", ReferralInvitesDto.serializer()).invites.map(::ticketOf)

    override suspend fun updateReferralMessage(ticketId: String, message: String): Result<ReferralTicket> = runCatching {
        val body = api.encode(ReferralMessageDto.serializer(), ReferralMessageDto(message.take(REFERRAL_MESSAGE_MAX)))
        ticketOf(api.user(invite(ticketId), ReferralInviteWrapDto.serializer(), HttpMethod.Put, body).invite)
    }.rethrowCancellation()

    override suspend fun markReferralSent(ticketId: String, sent: Boolean): Result<Unit> = runCatching {
        api.userUnit(invite(ticketId) + "/sent", HttpMethod.Put, api.encode(ReferralSentDto.serializer(), ReferralSentDto(sent)))
    }.rethrowCancellation()

    override suspend fun regenerateReferral(ticketId: String): Result<ReferralTicket> = runCatching {
        ticketOf(api.user(invite(ticketId), ReferralInviteWrapDto.serializer(), HttpMethod.Delete).invite)
    }.rethrowCancellation()

    private fun invite(id: String) = "/invites/${id.encodeURLPathPart()}"

    private fun ticketOf(d: ReferralInviteDto) = ReferralTicket(d.id, d.number, d.state, referralLink(api.base, d.code), d.message, d.expiresAt, d.invitee)

    /** Une interrogation ; une erreur passagère (réseau, 429, 5xx) compte comme « en attente ». */
    private suspend fun poll(profileId: String, code: SyncDeviceCode): String = try {
        api.user(
            base(profileId) + "/" + key(code.service) + "/device/poll", SyncPollDto.serializer(), HttpMethod.Post,
            api.encode(SyncPendingDto.serializer(), SyncPendingDto(code.pending)), profileId = profileId,
        ).status
    } catch (e: ApiException) {
        if (e.code != ApiException.NETWORK && e.status != 429 && e.status < 500) throw e
        "pending"
    }

    private fun base(profileId: String) = "/profiles/${profileId.encodeURLPathPart()}/sync"

    companion object {
        fun key(s: SyncService): String = s.name.lowercase()

        /** Lien d'invitation au foyer (data/foyerLink.ts du web). */
        fun foyerLink(base: String, token: String): String = base.trimEnd('/') + "/#/foyer/" + token.encodeURLPathPart()

        /** Lien de parrainage (data/invite.ts du web `inviteLink`). */
        fun referralLink(base: String, code: String): String = base.trimEnd('/') + "/?invite=" + code.encodeURLParameter()

        const val REFERRAL_MESSAGE_MAX = 280
    }
}
