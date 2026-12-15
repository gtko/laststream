package app.laststream.core.api

import kotlinx.serialization.Serializable

// Formes JSON de l'API /user de services/core (voir services/core/src/user/routes.ts et apps/web/src/data/userApi.ts).

@Serializable
data class TokenDto(val token: String, val expiresAt: String = "")

@Serializable
data class AccountDto(
    val id: String,
    val username: String = "",
    val isOwner: Boolean? = null,
    val role: String? = null,
)

@Serializable
data class MeDto(
    val account: AccountDto,
    val lockedProfileId: String? = null,
    val subscription: SubscriptionDto? = null,
    val community: Boolean? = null,
)

@Serializable
data class SubscriptionDto(val enabled: Boolean = false, val required: Boolean = false)

@Serializable
data class ProfileDto(
    val id: String,
    val name: String,
    val avatarColor: String? = null,
    val avatar: String? = null,
    val isKid: Boolean = false,
    val kidMaxAge: Int? = null,
    val hasPin: Boolean = false,
    val allowedCatalogs: List<String> = emptyList(),
    val isAdminProfile: Boolean? = null,
    val isMainProfile: Boolean? = null,
    val createdAt: String? = null,
)

@Serializable
data class ProfilesDto(val profiles: List<ProfileDto> = emptyList())

@Serializable
data class DeviceLoginStartDto(val code: String, val poll: String, val expiresAt: String, val interval: Int = 5)

@Serializable
data class DeviceLoginPollDto(
    val status: String,
    val token: String? = null,
    val expiresAt: String? = null,
    val profileId: String? = null,
)

@Serializable
data class AccountConfigDto(val config: String? = null)

@Serializable
data class EncodedConfigDto(val config: String? = null)

@Serializable
data class LibraryItemDto(
    val type: String,
    val tmdbId: Long? = null,
    val imdbId: String? = null,
    val title: String = "",
    val poster: String? = null,
    val addedAt: String = "",
)

@Serializable
data class LibraryDto(val items: List<LibraryItemDto> = emptyList())

@Serializable
data class LibraryWriteDto(val title: String, val poster: String? = null, val imdbId: String? = null)

@Serializable
data class ContinueItemDto(
    val type: String,
    val tmdbId: Long? = null,
    val imdbId: String? = null,
    val season: Int? = null,
    val episode: Int? = null,
    val positionSec: Double = 0.0,
    val durationSec: Double? = null,
    val updatedAt: String = "",
    val suggested: Boolean = false,
)

@Serializable
data class ContinueDto(val items: List<ContinueItemDto> = emptyList())

@Serializable
data class ProgressWriteDto(
    val type: String,
    val tmdbId: Long,
    val season: Int? = null,
    val episode: Int? = null,
    val positionSec: Long,
    val durationSec: Long,
)

@Serializable
data class TitleProgressItemDto(
    val season: Int? = null,
    val episode: Int? = null,
    val positionSec: Double = 0.0,
    val durationSec: Double = 0.0,
    val finished: Boolean = false,
)

@Serializable
data class TitleProgressDto(val items: List<TitleProgressItemDto> = emptyList())

@Serializable
data class PinDto(val pin: String)

@Serializable
data class LoginDto(val username: String, val password: String)

@Serializable
data class NameDto(val name: String)

@Serializable
data class PollDto(val poll: String)

@Serializable
data class ConfigWriteDto(val config: String?)

// ---------- Compte, synchro, foyer (Réglages) ----------

@Serializable
data class SignupInfoDto(val serverEmpty: Boolean = false, val inviteOnly: Boolean = true, val maintenance: Boolean = false)

@Serializable
data class InviterDto(val name: String = "", val handle: String? = null, val avatar: String? = null)

@Serializable
data class InviteCheckDto(val valid: Boolean = false, val reason: String? = null, val inviter: InviterDto? = null)

@Serializable
data class RegisterDto(val username: String, val password: String, val invite: String? = null)

@Serializable
data class PasswordDto(val password: String)

@Serializable
data class SyncOptionsDto(val history: Boolean = true, val watchlist: Boolean = true, val scrobble: Boolean = true, val playback: Boolean = true)

@Serializable
data class SyncLinkDto(
    val service: String = "",
    val connected: Boolean = true,
    val username: String? = null,
    val options: SyncOptionsDto? = null,
    val lastSyncAt: String? = null,
    val lastError: String? = null,
    val connectedAt: String? = null,
)

@Serializable
data class SyncServiceStateDto(val available: Boolean = false, val configured: Boolean = false, val link: SyncLinkDto? = null)

@Serializable
data class SyncStatesDto(val services: Map<String, SyncServiceStateDto> = emptyMap())

@Serializable
data class SyncDeviceDto(
    val userCode: String,
    val verificationUrl: String,
    val verificationUrlComplete: String? = null,
    val expiresAt: String = "",
    val interval: Int = 5,
    val pending: String,
)

@Serializable
data class SyncPendingDto(val pending: String)

@Serializable
data class SyncPollDto(val status: String, val link: SyncLinkDto? = null)

@Serializable
data class SyncRunDto(val force: Boolean = false)

@Serializable
data class HouseholdInviteDto(
    val id: String,
    val profileId: String,
    val profileName: String = "",
    val createdAt: String = "",
    val expiresAt: String = "",
    val state: String = "pending",
    val usedAt: String? = null,
)

@Serializable
data class HouseholdInvitesDto(val invites: List<HouseholdInviteDto> = emptyList(), val linkedProfileIds: List<String>? = null)

@Serializable
data class HouseholdCreateDto(val ttlHours: Int = 72)

@Serializable
data class HouseholdCreatedDto(val id: String, val token: String, val expiresAt: String = "")

/** Billet de parrainage (`InviteDto` de @laststream/protocol/social, `GET /user/invites`). */
@Serializable
data class ReferralInviteDto(
    val id: String,
    val code: String,
    val state: String = "free",
    val createdAt: String = "",
    val sentAt: String? = null,
    val usedAt: String? = null,
    val revokedAt: String? = null,
    val message: String? = null,
    val expiresAt: String? = null,
    val number: Int = 0,
    val invitee: String? = null,
)

@Serializable
data class ReferralInvitesDto(val quota: Int = 0, val invites: List<ReferralInviteDto> = emptyList())

/** Réponse de `PUT` / `DELETE /user/invites/:id`. */
@Serializable
data class ReferralInviteWrapDto(val invite: ReferralInviteDto)

/** Corps de `PUT /user/invites/:id` (mot du parrain, 280 caractères au plus). */
@Serializable
data class ReferralMessageDto(val message: String)

/** Corps de `PUT /user/invites/:id/sent`. */
@Serializable
data class ReferralSentDto(val sent: Boolean)
